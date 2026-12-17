// review:unreviewed

import { type AnyColumn, and, count, eq, getTableName, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import type { AnyPgTable, PgColumn, PgTable } from 'drizzle-orm/pg-core';
import {
  appConfig,
  type ChannelEntityType,
  type EntityType,
  entityIdColumnName,
  hierarchy,
  isProduct,
  type ProductEntityType,
  readGrants,
  readsWholeChannel,
  roles,
} from 'shared';
import type { ActorContext, DbContext, OrgContext } from '#/core/context';
import { channelTables } from '#/db/channel-tables.app';
import { executeNamed } from '#/db/prepared';
import { fileTables, imageColumns } from '#/db/storage-columns';
import { tenantRead } from '#/db/tenant-transaction';
import { hasDeletedAt } from '#/db/utils/audit-columns';
import { jsonbIntRaw } from '#/db/utils/jsonb-counters';
import { exactTotal, type ListTotalSource } from '#/db/utils/list-total';
import { servedColumns } from '#/db/utils/served-columns';
import { channelCountersTable } from '#/modules/entities/channel-counters-db';
import { zeroChannelCounts } from '#/modules/entities/helpers/build-zero-counts';
import { type ChannelCounts, countsReadableBy } from '#/modules/entities/helpers/channel-counts';
import { productCountersTable } from '#/modules/entities/product-counters-db';
import { syncStateTable } from '#/modules/entities/sync-state-db';
import { usersTable } from '#/modules/user/user-db';
import { type AccessContext, accessFrom } from '#/permissions/access';
import type { ChannelRow } from '#/permissions/read-grants';
import type { EntityModel, ResolvableTable, TableWithIdAndSlug } from '#/tables';
import { getEntityTable } from '#/tables';

const hasSlug = (table: ResolvableTable): table is TableWithIdAndSlug => 'slug' in table;

/** The counter rows of the given channel keys; a key without a row is left out. */
export const findChannelCountersByKeys = async (ctx: DbContext, { keys }: { keys: string[] }) =>
  ctx.var.db
    .select({ channelKey: channelCountersTable.channelKey, counts: channelCountersTable.counts })
    .from(channelCountersTable)
    .where(inArray(channelCountersTable.channelKey, keys));

/** Reads precomputed counters to avoid per-request aggregates. */
const channelCountsSelect = (entityType: ChannelEntityType) => {
  const children = hierarchy.getOrderedDescendants(entityType);
  const productChildren = children.filter((child) => isProduct(child));
  const col = '"channel_counters"."counts"';

  const roleJsonPairs = roles.all.map((role) => `'${role}', ${jsonbIntRaw(col, `m:c:${role}`)}`).join(', ');

  const entityJsonPairs = children.map((entity) => `'${entity}', ${jsonbIntRaw(col, `e:c:${entity}`)}`).join(', ');

  const entitySelfJsonPairs = children.map((entity) => `'${entity}', ${jsonbIntRaw(col, `e:c:h:${entity}`)}`).join(', ');

  // Product descendants only; `created` and `updated` are epoch ms or null.
  const activityJsonPairs = productChildren
    .map(
      (entity) =>
        `'${entity}', json_build_object('created', (${col}->>'e:li:h:${entity}')::bigint, 'updated', (${col}->>'e:lu:h:${entity}')::bigint)`,
    )
    .join(', ');

  return {
    membership: sql<ChannelCounts['membership']>`
      json_build_object(
        ${sql.raw(roleJsonPairs)},
        'pending', ${sql.raw(jsonbIntRaw(col, 'm:c:pending'))},
        'total', ${sql.raw(jsonbIntRaw(col, 'm:c:total'))}
      )`,
    entities: sql<ChannelCounts['entities']>`json_build_object(${sql.raw(entityJsonPairs)})`,
    entitiesSelf: sql<ChannelCounts['entitiesSelf']>`json_build_object(${sql.raw(entitySelfJsonPairs)})`,
    activity: sql<ChannelCounts['activity']>`json_build_object(${sql.raw(activityJsonPairs)})`,
  };
};

/**
 * Each channel's counts as the caller may read them; zeros while CDC has written none.
 * @returns The counts by channel id.
 */
export const readChannelCounts = async (ctx: DbContext & AccessContext, channelType: ChannelEntityType, channels: ChannelRow[]) => {
  const rows = channels.length
    ? await ctx.var.db
        .select({ channelKey: channelCountersTable.channelKey, ...channelCountsSelect(channelType) })
        .from(channelCountersTable)
        .where(
          inArray(
            channelCountersTable.channelKey,
            channels.map(({ id }) => id),
          ),
        )
    : [];
  const stored = new Map(rows.map(({ channelKey, ...counts }) => [channelKey, counts]));
  const access = accessFrom(ctx);
  return new Map(
    channels.map((channel) => [channel.id, countsReadableBy(access, channelType, channel, stored.get(channel.id) ?? zeroChannelCounts(channelType))]),
  );
};

/** How many users viewed a product; 0 before the first view. */
export const findProductViewCount = async (ctx: DbContext, { productId }: { productId: string }) => {
  const query = ctx.var.db
    .select({ viewCount: productCountersTable.viewCount })
    .from(productCountersTable)
    .where(eq(productCountersTable.productId, productId))
    .limit(1);
  const [counters] = await executeNamed(query);
  return counters?.viewCount ?? 0;
};

/** Pair with {@link productViewCountJoin}. */
export const productViewCountSelect = () => sql<number>`coalesce(${productCountersTable.viewCount}, 0)`.as('view_count');

/** The join condition of `product_counters` on a product id column. */
export const productViewCountJoin = (productIdColumn: AnyColumn) => eq(productCountersTable.productId, productIdColumn);

interface GetOrganizationPublishedCountOpts {
  organizationId: string;
  entityType: EntityType;
}

/** The organization's existing `entityType` rows as its counter row counts them; drafts never count. */
const getOrganizationPublishedCount = async (ctx: DbContext, { organizationId, entityType }: GetOrganizationPublishedCountOpts) => {
  const [row] = await ctx.var.db
    .select({ count: sql<number>`${sql.raw(jsonbIntRaw('"channel_counters"."counts"', `e:c:${entityType}`))}` })
    .from(channelCountersTable)
    .where(eq(channelCountersTable.channelKey, organizationId));
  return row?.count ?? 0;
};

interface ProductListTotalOpts {
  /** The list filters nothing beyond the read grants: no search, channel or field filter. */
  unfiltered: boolean;
  /** The list's `count()` query, run only for an exact total. */
  countQuery: PromiseLike<{ total: number }[]>;
}

/**
 * A product list's total: the organization's counter for an unfiltered list whose caller reads every `entityType` row
 * of the organization, an exact `COUNT` otherwise.
 */
export const productListTotal = (
  ctx: OrgContext,
  entityType: ProductEntityType,
  { unfiltered, countQuery }: ProductListTotalOpts,
): ListTotalSource => {
  const organizationId = ctx.var.organization.id;
  if (!unfiltered || !readsWholeChannel(readGrants(accessFrom(ctx), entityType, organizationId), { organization: organizationId })) {
    return exactTotal(countQuery);
  }
  return { kind: 'counter', getTotal: () => getOrganizationPublishedCount(ctx, { organizationId, entityType }) };
};

/**
 * Counts the tenant's existing `entityType` rows, drafts included, on the table: a counter row would wait for CDC.
 * A product table sits under RLS: its count runs in a tenant transaction, the caller's when it holds one.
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
 * The sync books' generation, which CDC moves on at each rebuild; a client that holds another generation refetches.
 * @returns 1 on a database whose books were never rebuilt.
 */
export const findSyncGeneration = async (ctx: DbContext): Promise<number> => {
  const [state] = await ctx.var.db.select({ generation: syncStateTable.generation }).from(syncStateTable).limit(1);
  return state?.generation ?? 1;
};

interface ResolveEntityOpts<T extends ChannelEntityType | ProductEntityType> {
  entityType: T;
  identifier: string;
  /** The tenant the row must belong to: the guard's, or the tenant of the row that named the id. */
  tenantId: string;
  bySlug?: boolean;
  /** Locks the row for the caller's read-write transaction; a product's lock never blocks inserts referencing it. */
  forUpdate?: boolean;
}

const lookupWhere = (table: AnyPgTable & { tenantId: PgColumn }, tenantId: string, identity: SQL) => {
  // An empty tenant id is a caller's bug and must never read every tenant.
  if (!tenantId) throw new Error('Entity lookup refused: no tenant');
  return and(eq(table.tenantId, tenantId), identity, hasDeletedAt(table) ? isNull(table.deletedAt) : undefined);
};

/**
 * A row inside `tenantId`, with no permission check: handlers read via `getValidChannel` or `getValidProduct`.
 * The row holds served columns only: a response may spread it.
 * @returns undefined for a missing or soft-deleted row and for a row of another tenant.
 * @throws An empty `tenantId`.
 */
export const resolveEntity = async <T extends ChannelEntityType | ProductEntityType>(
  ctx: DbContext,
  { entityType, identifier, tenantId, bySlug = false, forUpdate = false }: ResolveEntityOpts<T>,
): Promise<EntityModel<T> | undefined> => {
  const table: ResolvableTable & { tenantId: PgColumn } = getEntityTable(entityType);

  if (bySlug && !hasSlug(table)) return undefined;
  const identity = bySlug && hasSlug(table) ? eq(table.slug, identifier) : eq(table.id, identifier);

  const columns = servedColumns<PgTable>(table);
  const query = ctx.var.db
    .select(columns)
    .from(table)
    .where(lookupWhere(table, tenantId, identity));
  const [entity] = await executeNamed(forUpdate ? query.for(isProduct(entityType) ? 'no key update' : 'update') : query);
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
    /** Locks the rows in id order: two writes over shared rows wait in turn and never deadlock. */
    forUpdate?: boolean;
  },
): Promise<EntityModel<T>[]> => {
  if (!ids.length) return [];

  const table: ResolvableTable & { tenantId: PgColumn } = getEntityTable(entityType);
  const columns = servedColumns<PgTable>(table);
  const query = ctx.var.db
    .select(columns)
    .from(table)
    .where(lookupWhere(table, tenantId, inArray(table.id, ids)));
  const entities = forUpdate ? await query.orderBy(table.id).for(isProduct(entityType) ? 'no key update' : 'update') : await query;
  return entities as EntityModel<T>[];
};

/** The rows a slug must be free among: a channel's tenant, or every user, since a user spans tenants. */
export type SlugLookup = { entityType: ChannelEntityType; tenantId: string } | { entityType: 'user' };

/**
 * Whether an existing row of the lookup holds `slug`.
 * @throws An empty `tenantId`.
 */
export const slugTaken = async (ctx: DbContext, { slug, ...lookup }: SlugLookup & { slug: string }) => {
  const table: TableWithIdAndSlug = getEntityTable(lookup.entityType);
  const identity = eq(table.slug, slug);
  const live = hasDeletedAt(table) ? isNull(table.deletedAt) : undefined;
  const where = 'tenantId' in lookup ? lookupWhere(getEntityTable(lookup.entityType), lookup.tenantId, identity) : and(identity, live);
  const [row] = await ctx.var.db.select({ id: table.id }).from(table).where(where).limit(1);
  return !!row;
};

interface FindRangeIdsOpts {
  entityType: ProductEntityType;
  afterSeq: number;
  /** The rows the caller may read, in the organization it names (`listedProductsWhere`). */
  readWhere: SQL;
  /** The most rows read, in no order. */
  limit: number;
}

/**
 * Rows sequenced after `afterSeq`; a tombstone shows only in a transaction that includes deleted rows.
 * @returns Existing and tombstone ids, and the highest seq among them, null when none.
 */
export const findRangeIds = async (ctx: DbContext, { entityType, afterSeq, readWhere, limit }: FindRangeIdsOpts) => {
  const table = getEntityTable(entityType);
  const deletedAtSelect = hasDeletedAt(table) ? sql.raw('deleted_at') : sql.raw('NULL');

  // pg returns an int8 `seq` as text and a timestamptz as a Date.
  const result = await ctx.var.db.execute<{ id: string; deletedAt: Date | null; seq: string }>(sql`
    SELECT id, ${deletedAtSelect} AS "deletedAt", seq
    FROM ${table}
    WHERE seq > ${afterSeq} AND ${readWhere}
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

interface FindNamedFileKeysOpts {
  tenantId: string;
  /** Storage keys to look for among the files' variants. */
  keys: string[];
}

/** The keys among `keys` that a product row of the tenant names, a tombstone only in an `includeDeleted` transaction. */
export const findNamedFileKeys = async (ctx: DbContext, { tenantId, keys }: FindNamedFileKeysOpts): Promise<Set<string>> => {
  if (keys.length === 0) return new Set();
  const files = fileTables().map((table) => sql`SELECT keys FROM ${sql.identifier(table)} WHERE tenant_id = ${tenantId}`);
  const { rows } = await ctx.var.db.execute<{ key: string }>(sql`
    SELECT DISTINCT variant.value AS key
    FROM (${sql.join(files, sql` UNION ALL `)}) AS file, jsonb_each_text(file.keys) AS variant
    WHERE variant.value IN ${keys}`);
  return new Set(rows.map((row) => row.key));
};

interface FindNamedImageKeysOpts {
  /** Storage keys to look for among the image URLs. */
  keys: string[];
  /** Whose rows can still name a key: the user's own row, the organization's and its channels' rows, or any row. */
  holder: { userId: string } | { organizationId: string } | 'any';
}

/**
 * The keys among `keys` that an image column of the holder's rows still names, parsed as `publicKeyOf` does.
 * Only the holder's rows keep an upload stored: an image column takes any URL on the public CDN.
 */
export const findNamedImageKeys = async (ctx: DbContext, { keys, holder }: FindNamedImageKeysOpts): Promise<Set<string>> => {
  if (keys.length === 0) return new Set();
  const base = `${appConfig.s3.publicCDNUrl}/`;
  const users = { table: getTableName(usersTable), column: 'id' };
  const channels = Object.entries(channelTables).map(([type, table]) => ({
    table: getTableName(table()),
    column: type === 'organization' ? 'id' : entityIdColumnName('organization'),
  }));
  const [tables, id] = holder === 'any' ? [[users, ...channels]] : 'userId' in holder ? [[users], holder.userId] : [channels, holder.organizationId];
  const urls = tables.flatMap(({ table, column }) => {
    const heldWhere = id === undefined ? sql`true` : sql`${sql.identifier(column)} = ${id}`;
    return imageColumns.map((imageColumn) => sql`SELECT ${sql.identifier(imageColumn)} AS url FROM ${sql.identifier(table)} WHERE ${heldWhere}`);
  });
  const keyOfUrl = sql`ltrim(substr(image.url, ${base.length + 1}::int), '/')`;
  const { rows } = await ctx.var.db.execute<{ key: string }>(sql`
    SELECT DISTINCT ${keyOfUrl} AS key
    FROM (${sql.join(urls, sql` UNION ALL `)}) AS image
    WHERE starts_with(image.url, ${base}) AND ${keyOfUrl} IN ${keys}`);
  return new Set(rows.map((row) => row.key));
};
