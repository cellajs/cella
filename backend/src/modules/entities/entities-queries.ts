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

/** Fetches `channel_counters` rows for the given keys; missing keys are omitted. */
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
 * Fetches each channel's counts filtered by the caller's read permissions; defaults to zeros if absent.
 * @returns Readable counts keyed by channel id.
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

/** Returns the unique viewer count for a product (0 if unviewed). */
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

/** Join condition linking `product_counters` to a product id column. */
export const productViewCountJoin = (productIdColumn: AnyColumn) => eq(productCountersTable.productId, productIdColumn);

interface GetOrganizationPublishedCountOpts {
  organizationId: string;
  entityType: EntityType;
}

// Reads the organization's published `entityType` count from `channel_counters` (excludes drafts).
const getOrganizationPublishedCount = async (ctx: DbContext, { organizationId, entityType }: GetOrganizationPublishedCountOpts) => {
  const [row] = await ctx.var.db
    .select({ count: sql<number>`${sql.raw(jsonbIntRaw('"channel_counters"."counts"', `e:c:${entityType}`))}` })
    .from(channelCountersTable)
    .where(eq(channelCountersTable.channelKey, organizationId));
  return row?.count ?? 0;
};

interface ProductListTotalOpts {
  /** True when no search, channel, or field filters are applied beyond read grants. */
  unfiltered: boolean;
  /** Exact `COUNT` query, executed only when the counter cannot be used. */
  countQuery: PromiseLike<{ total: number }[]>;
}

/** Uses the organization counter for unfiltered full-org product reads, or an exact `COUNT` otherwise. */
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

/** Counts existing `entityType` rows (including drafts) directly on the table; runs in `tenantRead` for RLS-protected products. */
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

/** Returns the current sync counter generation, incremented on each CDC rebuild (defaults to 1). */
export const findSyncGeneration = async (ctx: DbContext): Promise<number> => {
  const [state] = await ctx.var.db.select({ generation: syncStateTable.generation }).from(syncStateTable).limit(1);
  return state?.generation ?? 1;
};

interface ResolveEntityOpts<T extends ChannelEntityType | ProductEntityType> {
  entityType: T;
  identifier: string;
  /** Required tenant id for the lookup. */
  tenantId: string;
  bySlug?: boolean;
  /** Locks the row in the active transaction (`FOR NO KEY UPDATE` for products, `FOR UPDATE` for channels). */
  forUpdate?: boolean;
}

const lookupWhere = (table: AnyPgTable & { tenantId: PgColumn }, tenantId: string, identity: SQL) => {
  // Guard against an empty tenant id matching across tenants.
  if (!tenantId) throw new Error('Entity lookup refused: no tenant');
  return and(eq(table.tenantId, tenantId), identity, hasDeletedAt(table) ? isNull(table.deletedAt) : undefined);
};

/**
 * Fetches a single entity row within `tenantId` (served columns only, no permission check).
 * @returns The row, or undefined if missing, soft-deleted, or in another tenant.
 * @throws Error when `tenantId` is empty.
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

/** Fetches served columns for matching `ids` within `tenantId`; missing or foreign ids are omitted. */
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
    /** Locks rows in id order to prevent deadlocks across concurrent writes. */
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

/** Scope for slug uniqueness: within a tenant for channels, or global for users. */
export type SlugLookup = { entityType: ChannelEntityType; tenantId: string } | { entityType: 'user' };

/**
 * Returns true if an existing row in the lookup scope already uses `slug`.
 * @throws Error when `tenantId` is empty.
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
  /** Caller's read permission predicate (`listedProductsWhere`). */
  readWhere: SQL;
  /** Maximum number of rows to return (unordered). */
  limit: number;
}

/**
 * Fetches ids of rows sequenced after `afterSeq`; tombstones appear only when the transaction includes deleted rows.
 * @returns Updated ids, deleted ids, and the highest `seq` seen (null when empty).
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
  keys: string[];
}

/** Returns the subset of `keys` still referenced by file tables in `tenantId` (tombstones only in `includeDeleted` transactions). */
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
  keys: string[];
  /** Scope of rows checked for image references: one user, one organization and its channels, or all rows. */
  holder: { userId: string } | { organizationId: string } | 'any';
}

/** Returns the subset of `keys` still referenced by image columns in `holder`, parsed like `publicKeyOf`. */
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
