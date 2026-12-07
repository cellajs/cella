import type { z } from '@hono/zod-openapi';
import { type AnyColumn, and, count, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import type { AnyPgTable, PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { type ChannelEntityType, type EntityType, hierarchy, isProduct, type ProductEntityType, roles } from 'shared';
import type { ActorContext, DbContext } from '#/core/context';
import { tenantRead } from '#/db/tenant-context';
import { hasDeletedAt } from '#/db/utils/audit-columns';
import { jsonbIntRaw } from '#/db/utils/jsonb-counters';
import { hasPublishedAt } from '#/db/utils/published-predicate';
import { servedColumns } from '#/db/utils/served-columns';
import { channelCountersTable } from '#/modules/entities/channel-counters-db';
import { zeroChannelCounts } from '#/modules/entities/helpers/build-zero-counts';
import { productCountersTable } from '#/modules/entities/product-counters-db';
import { syncStateTable } from '#/modules/entities/sync-state-db';
import type { membershipCountSchema } from '#/schemas';
import type { EntityModel, ResolvableTable, TableWithIdAndSlug } from '#/tables';
import { getEntityTable } from '#/tables';

const hasSlug = (table: ResolvableTable): table is TableWithIdAndSlug => 'slug' in table;

/** The counter rows of the given channel keys; a key without a row is left out. */
export const findChannelCountersByKeys = async (ctx: DbContext, { keys }: { keys: string[] }) =>
  ctx.var.db
    .select({ channelKey: channelCountersTable.channelKey, counts: channelCountersTable.counts })
    .from(channelCountersTable)
    .where(inArray(channelCountersTable.channelKey, keys));

/** Projects precomputed values from `channelCountersTable`, avoiding per-request aggregates. */
export const getChannelCountsSelect = (entityType: ChannelEntityType) => {
  const children = hierarchy.getOrderedDescendants(entityType);
  const productChildren = children.filter((child) => isProduct(child));
  const col = '"channel_counters"."counts"';

  // { admin: N, member: N, ..., pending: N, total: N }
  const roleJsonPairs = roles.all.map((role) => `'${role}', ${jsonbIntRaw(col, `m:c:${role}`)}`).join(', ');

  // { attachment: N, ... }
  const entityJsonPairs = children.map((entity) => `'${entity}', ${jsonbIntRaw(col, `e:c:${entity}`)}`).join(', ');

  const entitySelfJsonPairs = children.map((entity) => `'${entity}', ${jsonbIntRaw(col, `e:c:h:${entity}`)}`).join(', ');

  // Product descendants only: { attachment: { created: epochMs | null, updated: epochMs | null }, ... }
  const activityJsonPairs = productChildren
    .map(
      (entity) =>
        `'${entity}', json_build_object('created', (${col}->>'e:li:h:${entity}')::bigint, 'updated', (${col}->>'e:lu:h:${entity}')::bigint)`,
    )
    .join(', ');

  const countsSelect = {
    membership: sql<z.infer<typeof membershipCountSchema>>`
      json_build_object(
        ${sql.raw(roleJsonPairs)},
        'pending', ${sql.raw(jsonbIntRaw(col, 'm:c:pending'))},
        'total', ${sql.raw(jsonbIntRaw(col, 'm:c:total'))}
      )`,
    entities: sql<Record<(typeof children)[number], number>>`json_build_object(${sql.raw(entityJsonPairs)})`,
    entitiesSelf: sql<Record<(typeof children)[number], number>>`json_build_object(${sql.raw(entitySelfJsonPairs)})`,
    activity: sql<
      Record<(typeof productChildren)[number], { created: number | null; updated: number | null }>
    >`json_build_object(${sql.raw(activityJsonPairs)})`,
  };

  return { countsSelect };
};

/** How many users viewed a product; 0 before the first view. */
export const findProductViewCount = async (ctx: DbContext, { productId }: { productId: string }) => {
  const [counters] = await ctx.var.db
    .select({ viewCount: productCountersTable.viewCount })
    .from(productCountersTable)
    .where(eq(productCountersTable.productId, productId))
    .limit(1);
  return counters?.viewCount ?? 0;
};

/** Pair with {@link productViewCountJoin}. */
export const productViewCountSelect = () => sql<number>`coalesce(${productCountersTable.viewCount}, 0)`.as('view_count');

/** The join condition of `product_counters` on a product id column, for {@link productViewCountSelect}. */
export const productViewCountJoin = (productIdColumn: AnyColumn) => eq(productCountersTable.productId, productIdColumn);

/** The counts of one channel from its counter row; zeros while CDC has written none. */
export const getChannelCounts = async (ctx: DbContext, { entityType, entityId }: { entityType: ChannelEntityType; entityId: string }) => {
  const { countsSelect } = getChannelCountsSelect(entityType);

  const [counts] = await ctx.var.db.select(countsSelect).from(channelCountersTable).where(eq(channelCountersTable.channelKey, entityId));
  return counts ?? zeroChannelCounts(entityType);
};

interface GetOrganizationEntityCountOpts {
  organizationId: string;
  entityType: EntityType;
}

/**
 * Reads `e:c:{entityType}` from the org's counter row: the organization's live rows of the type, and of a product
 * that keeps drafts the published ones alone. The total of a list that shows no draft to anyone.
 */
export const getOrganizationPublishedCount = async (ctx: DbContext, { organizationId, entityType }: GetOrganizationEntityCountOpts) => {
  const [row] = await ctx.var.db
    .select({ count: sql<number>`${sql.raw(jsonbIntRaw('"channel_counters"."counts"', `e:c:${entityType}`))}` })
    .from(channelCountersTable)
    .where(eq(channelCountersTable.channelKey, organizationId));
  return row?.count ?? 0;
};

/**
 * The organization's live rows of the type, drafts included. A product that keeps drafts is counted on its table,
 * since its counter follows published rows only; any other type reads the counter. A product table sits under RLS,
 * where a bare connection reads no row: on one the count opens its own tenant transaction.
 */
export const getOrganizationEntityCount = async (ctx: ActorContext, { organizationId, entityType }: GetOrganizationEntityCountOpts) => {
  const table = isProduct(entityType) ? getEntityTable(entityType) : null;
  if (!table || !hasPublishedAt(table)) return getOrganizationPublishedCount(ctx, { organizationId, entityType });

  const countRows = async (readCtx: DbContext) => {
    const deletedFilter = hasDeletedAt(table) ? sql.raw(' AND deleted_at IS NULL') : sql.raw('');
    const [row] = await readCtx.var.db.select({ count: count() }).from(table).where(sql`organization_id = ${organizationId}${deletedFilter}`);
    return row.count;
  };
  return tenantRead(ctx, countRows);
};

/**
 * The rows of `entityType` the context's tenant holds, drafts included and tombstones left out, counted on the table:
 * what a tenant quota compares with. A counter row would make the quota wait for the CDC worker. A product table sits
 * under RLS, so on one the count opens a tenant transaction unless the caller holds one.
 */
export const countTenantEntityRows = async (ctx: ActorContext, { entityType }: { entityType: ChannelEntityType | ProductEntityType }) => {
  const table: AnyPgTable & { tenantId: PgColumn } = getEntityTable(entityType);
  const countRows = async (readCtx: DbContext) => {
    const live = hasDeletedAt(table) ? isNull(table.deletedAt) : undefined;
    const [row] = await readCtx.var.db
      .select({ total: count() })
      .from(table)
      .where(and(eq(table.tenantId, ctx.var.tenantId), live));
    return row.total;
  };
  return isProduct(entityType) ? tenantRead(ctx, countRows) : countRows(ctx);
};

/**
 * The generation of the sync books. The CDC worker moves it on whenever it rebuilt them, and a client that holds
 * another one refetches.
 * @returns The generation, 1 on a database whose books were never rebuilt.
 */
export const findSyncGeneration = async (ctx: DbContext): Promise<number> => {
  const [state] = await ctx.var.db.select({ generation: syncStateTable.generation }).from(syncStateTable).limit(1);
  return state?.generation ?? 1;
};

interface ResolveEntityOpts<T extends ChannelEntityType | ProductEntityType> {
  entityType: T;
  identifier: string;
  /** The tenant the row must belong to: the guard's, or the tenant of the row that named the id (an invitation, an LTI context, a share code). */
  tenantId: string;
  bySlug?: boolean;
  /**
   * Locks the row until the caller's transaction ends; needs a read-write transaction. A channel is locked `FOR
   * UPDATE`, so a create that holds its home's `public` under `forShare` waits for the write or the write for it; a
   * product `FOR NO KEY UPDATE`, so inserts that reference it do not wait.
   */
  forUpdate?: boolean;
  /** Holds the row against a `forUpdate` of a channel until the caller's transaction ends, for the create that reads its home's `public`. */
  forShare?: boolean;
}

/** The live-row condition of a lookup inside one tenant. */
const lookupWhere = (table: AnyPgTable & { tenantId: PgColumn }, tenantId: string, identity: SQL) => {
  // A tenant id comes from a guard or a stored row; an empty one is a caller's bug that must not read every tenant.
  if (!tenantId) throw new Error('Entity lookup refused: no tenant');
  return and(eq(table.tenantId, tenantId), identity, hasDeletedAt(table) ? isNull(table.deletedAt) : undefined);
};

/**
 * A channel or product row by id, or by slug when `bySlug`, inside `tenantId`. It runs no permission check: a route
 * handler reads through `getValidChannel` or `getValidProduct`. The row comes as served (`servedColumns`), since a
 * response may spread it.
 * @returns undefined for a missing or soft-deleted row and for a row of another tenant.
 * @throws An empty `tenantId`.
 */
export const resolveEntity = async <T extends ChannelEntityType | ProductEntityType>(
  ctx: DbContext,
  { entityType, identifier, tenantId, bySlug = false, forUpdate = false, forShare = false }: ResolveEntityOpts<T>,
): Promise<EntityModel<T> | undefined> => {
  const table: ResolvableTable & { tenantId: PgColumn } = getEntityTable(entityType);

  // A slug names no row of a type without a slug column.
  if (bySlug && !hasSlug(table)) return undefined;
  const identity = bySlug && hasSlug(table) ? eq(table.slug, identifier) : eq(table.id, identifier);

  const columns = servedColumns<PgTable>(table);
  const query = ctx.var.db
    .select(columns)
    // biome-ignore lint/suspicious/noExplicitAny: Drizzle .from() rejects generic table types (https://github.com/drizzle-team/drizzle-orm/issues/4367)
    .from(table as any)
    .where(lookupWhere(table, tenantId, identity));
  const lock = forUpdate ? (isProduct(entityType) ? 'no key update' : 'update') : forShare ? 'key share' : undefined;
  const [entity] = lock ? await query.for(lock) : await query;
  return entity as EntityModel<T> | undefined;
};

/** The rows of `ids` inside `tenantId`, as {@link resolveEntity} reads one; a missing or foreign id is left out. */
export const resolveEntities = async <T extends ChannelEntityType | ProductEntityType>(
  ctx: DbContext,
  {
    entityType,
    ids,
    tenantId,
    forUpdate = false,
  }: {
    entityType: T;
    ids: string[];
    tenantId: string;
    /** Locks the rows as {@link resolveEntity} locks one, in id order: two writes over shared rows wait in turn and never deadlock. */
    forUpdate?: boolean;
  },
): Promise<Array<EntityModel<T>>> => {
  if (!ids.length) return [];

  const table: ResolvableTable & { tenantId: PgColumn } = getEntityTable(entityType);
  const columns = servedColumns<PgTable>(table);
  const query = ctx.var.db
    .select(columns)
    // biome-ignore lint/suspicious/noExplicitAny: Drizzle .from() rejects generic table types (https://github.com/drizzle-team/drizzle-orm/issues/4367)
    .from(table as any)
    .where(lookupWhere(table, tenantId, inArray(table.id, ids)));
  const entities = forUpdate ? await query.orderBy(table.id).for(isProduct(entityType) ? 'no key update' : 'update') : await query;
  return entities as Array<EntityModel<T>>;
};

/** The rows a slug must be free among: a channel's tenant, or every user, since a user spans tenants. */
export type SlugLookup = { entityType: ChannelEntityType; tenantId: string } | { entityType: 'user' };

/**
 * Whether a live row of the lookup holds `slug`. Answers no row.
 * @throws An empty `tenantId`.
 */
export const slugTaken = async (ctx: DbContext, { slug, ...lookup }: SlugLookup & { slug: string }) => {
  const table: TableWithIdAndSlug = getEntityTable(lookup.entityType);
  const identity = eq(table.slug, slug);
  const live = hasDeletedAt(table) ? isNull(table.deletedAt) : undefined;
  const where = 'tenantId' in lookup ? lookupWhere(getEntityTable(lookup.entityType), lookup.tenantId, identity) : and(identity, live);
  const [row] = await ctx.var.db
    .select({ id: table.id })
    // biome-ignore lint/suspicious/noExplicitAny: Drizzle .from() rejects generic table types (https://github.com/drizzle-team/drizzle-orm/issues/4367)
    .from(table as any)
    .where(where)
    .limit(1);
  return !!row;
};

interface FindChangedEntityDeltaIdsOpts {
  entityType: ProductEntityType;
  organizationId: string;
  afterSeq: number;
  /** The rows the caller may read (`buildCollectionReadWhere`). */
  readWhere: SQL;
  /** The most rows read, in no order. */
  limit: number;
}

/**
 * The ids of an organization's rows stamped after `afterSeq`, split into live rows and soft-delete tombstones, and the
 * highest seq among them (null when none). A tombstone is read only in a transaction that includes deleted rows.
 */
export const findChangedEntityDeltaIds = async (
  ctx: DbContext,
  { entityType, organizationId, afterSeq, readWhere, limit }: FindChangedEntityDeltaIdsOpts,
) => {
  const table = getEntityTable(entityType);
  const deletedAtSelect = hasDeletedAt(table) ? sql.raw('deleted_at') : sql.raw('NULL');

  // pg returns an int8 `seq` as text and a timestamptz as a Date.
  const result = await ctx.var.db.execute<{ id: string; deletedAt: Date | null; seq: string }>(sql`
    SELECT id, ${deletedAtSelect} AS "deletedAt", seq
    FROM ${table}
    WHERE seq > ${afterSeq} AND organization_id = ${organizationId} AND ${readWhere}
    LIMIT ${limit}
  `);

  const updatedIds: string[] = [];
  const deletedIds: string[] = [];
  let untilSeq: number | null = null;

  for (const row of result.rows) {
    (row.deletedAt ? deletedIds : updatedIds).push(row.id);
    untilSeq = Math.max(untilSeq ?? 0, Number(row.seq));
  }

  return { updatedIds, deletedIds, untilSeq };
};
