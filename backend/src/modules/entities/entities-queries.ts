// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { type AnyColumn, and, count, eq, getTableName, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import type { AnyPgTable, PgColumn, PgTable } from 'drizzle-orm/pg-core';
import {
  appConfig,
  type ChannelEntityType,
  type ChannelTypeBelowOrganization,
  type EntityType,
  entityIdColumnName,
  hierarchy,
  type ProductEntityType,
  readGrants,
  readsWholeChannel,
} from 'shared';
import type { ActorContext, DbContext, OrgContext } from '#/core/context';
import { channelTables } from '#/db/channel-tables.gen';
import { executeNamed } from '#/db/prepared';
import { fileTables, imageColumns } from '#/db/storage-columns';
import { tenantRead } from '#/db/tenant-transaction';
import { hasDeletedAt } from '#/db/utils/audit-columns';
import { cappedTotal, type ListTotalSource, type RowsQuery } from '#/db/utils/list-total';
import { servedColumns } from '#/db/utils/served-columns';
import { channelCountersTable } from '#/modules/entities/channel-counters-db';
import { entityCountPrefix, generationKey } from '#/modules/entities/counter-keys';
import { countsReadableBy, toChannelCounts } from '#/modules/entities/helpers/channel-counts';
import { productCountersTable } from '#/modules/entities/product-counters-db';
import { usersTable } from '#/modules/user/user-db';
import { type AccessContext, accessFrom } from '#/permissions/access';
import type { ChannelRow } from '#/permissions/read-grants';
import type { OrderBy } from '#/schemas/common-schemas';
import type { EntityModel, ResolvableTable, TableWithIdAndSlug } from '#/tables';
import { getEntityTable } from '#/tables';
import type { PageSlice } from '#/utils/list-page';
import type { SeqRange } from '#/utils/seq-range';

const hasSlug = (table: ResolvableTable): table is TableWithIdAndSlug => 'slug' in table;

interface ResolveEntityOpts<T extends ChannelEntityType | ProductEntityType> {
  entityType: T;
  identifier: string;
  /** Required organization id for the lookup. */
  organizationId: string;
  bySlug?: boolean;
  /** Locks the row in the active transaction (`FOR NO KEY UPDATE` for products, `FOR UPDATE` for channels). */
  forUpdate?: boolean;
}

/**
 * Fetches a single entity row within `organizationId` (served columns only, no permission check).
 * @returns The row, or undefined if missing, soft-deleted, or in another organization.
 * @throws Error when `organizationId` is empty.
 */
export async function resolveEntity<T extends ChannelEntityType | ProductEntityType>(
  ctx: DbContext,
  { entityType, identifier, organizationId, bySlug = false, forUpdate = false }: ResolveEntityOpts<T>,
): Promise<EntityModel<T> | undefined> {
  const table: ResolvableTable = getEntityTable(entityType);

  if (bySlug && !hasSlug(table)) return undefined;
  const identity = bySlug && hasSlug(table) ? eq(table.slug, identifier) : eq(table.id, identifier);

  const columns = servedColumns<PgTable>(table);
  const query = ctx.var.db
    .select(columns)
    .from(table)
    .where(lookupWhere(entityType, organizationId, identity));
  const [entity] = await executeNamed(forUpdate ? query.for(hierarchy.isProduct(entityType) ? 'no key update' : 'update') : query);
  return entity as EntityModel<T> | undefined;
}

function lookupWhere(entityType: ChannelEntityType | ProductEntityType, organizationId: string, identity: SQL) {
  // Guard against an empty organization id matching across organizations.
  if (!organizationId) throw new Error('Entity lookup rejected: no organization');
  const table: AnyPgTable = getEntityTable(entityType);
  return and(eq(organizationColumnOf(entityType), organizationId), identity, hasDeletedAt(table) ? isNull(table.deletedAt) : undefined);
}

/** Fetches served columns for matching `ids` within `organizationId`; missing or foreign ids are omitted. */
export async function resolveEntities<T extends ChannelEntityType | ProductEntityType>(
  ctx: DbContext,
  {
    entityType,
    ids,
    organizationId,
    forUpdate = false,
  }: {
    entityType: T;
    ids: string[];
    organizationId: string;
    /** Locks rows in id order to prevent deadlocks across concurrent writes. */
    forUpdate?: boolean;
  },
): Promise<EntityModel<T>[]> {
  if (!ids.length) return [];

  const table: ResolvableTable = getEntityTable(entityType);
  const columns = servedColumns<PgTable>(table);
  const query = ctx.var.db
    .select(columns)
    .from(table)
    .where(lookupWhere(entityType, organizationId, inArray(table.id, ids)));
  const entities = forUpdate ? await query.orderBy(table.id).for(hierarchy.isProduct(entityType) ? 'no key update' : 'update') : await query;
  return entities as EntityModel<T>[];
}

/** Scope for slug uniqueness: within an organization for channels below it, across tenants for organizations and users. */
export type SlugLookup = { entityType: ChannelTypeBelowOrganization; organizationId: string } | { entityType: 'organization' | 'user' };

/**
 * Returns true if an existing row in the lookup scope already uses `slug`.
 * @throws Error when `organizationId` is empty.
 */
export async function slugTaken(ctx: DbContext, { slug, ...lookup }: SlugLookup & { slug: string }) {
  const table: TableWithIdAndSlug = getEntityTable(lookup.entityType);
  const identity = eq(table.slug, slug);
  const live = hasDeletedAt(table) ? isNull(table.deletedAt) : undefined;
  const where = 'organizationId' in lookup ? lookupWhere(lookup.entityType, lookup.organizationId, identity) : and(identity, live);
  const [row] = await ctx.var.db.select({ id: table.id }).from(table).where(where).limit(1);
  return !!row;
}

/** The column holding a row's organization id: on `organizations`, the row's own id. */
export function organizationColumnOf(entityType: ChannelEntityType | ProductEntityType): PgColumn {
  if (entityType === 'organization') return getEntityTable('organization').id;
  const table: AnyPgTable & { organizationId: PgColumn } = getEntityTable(entityType);
  return table.organizationId;
}

/** Counts existing `entityType` rows (including drafts) directly on the table; runs in `tenantRead` for RLS-protected products. */
export async function countTenantEntityRows(ctx: ActorContext, { entityType }: { entityType: ChannelEntityType | ProductEntityType }) {
  const table: AnyPgTable = getEntityTable(entityType);
  const countRows = async (readCtx: DbContext) => {
    const live = hasDeletedAt(table) ? isNull(table.deletedAt) : undefined;
    const [row] = await readCtx.var.db
      .select({ total: count() })
      .from(table)
      .where(and(eq(organizationColumnOf(entityType), ctx.var.organizationId), live));
    return row.total;
  };
  return hierarchy.isProduct(entityType) ? tenantRead(ctx, countRows) : countRows(ctx);
}

/** The `channel_counters` rows of the given channels; a channel without a row is left out. */
export const findChannelCounters = async (ctx: DbContext, { channelIds }: { channelIds: string[] }) =>
  ctx.var.db
    .select({ channelId: channelCountersTable.channelId, counts: channelCountersTable.counts })
    .from(channelCountersTable)
    .where(inArray(channelCountersTable.channelId, channelIds));

/**
 * Finds each channel's counts filtered by the caller's read permissions; defaults to zeros if absent.
 * @returns Readable counts keyed by channel id.
 */
export async function findChannelCounts(ctx: DbContext & AccessContext, channelType: ChannelEntityType, channels: ChannelRow[]) {
  const rows = channels.length ? await findChannelCounters(ctx, { channelIds: channels.map(({ id }) => id) }) : [];
  const stored = new Map(rows.map(({ channelId, counts }) => [channelId, counts]));
  const access = accessFrom(ctx);
  return new Map(
    channels.map((channel) => [
      channel.id,
      countsReadableBy(access, channelType, channel, toChannelCounts(channelType, stored.get(channel.id) ?? {})),
    ]),
  );
}

/** What the page query of a product list takes, by the list's query schema. */
export type ProductPageOpts<TQuerySchema extends z.ZodType<{ orderBy: { field: string; direction: 'asc' | 'desc' } }>> = OrderBy<TQuerySchema> &
  PageSlice & {
    /** The rows the caller may read in the request's organization (`listedProductsWhere`). */
    listed: SQL;
    /** The list's own filters; without one and without a search, `productListTotal` can read the counter. */
    filters: SQL[];
    q?: string;
    range?: SeqRange;
  };

interface ProductListTotalOpts {
  /** True when the list applies no filter and no search to the published rows the caller may read. */
  unfiltered: boolean;
  /** The list's rows with one selected column, counted to `totalCap` when the counter cannot be used. */
  rows: RowsQuery;
}

/**
 * The organization's counter for an unfiltered product list of a caller who reads the whole organization: any other list is counted.
 * A list that adds the caller's drafts passes `cappedTotal`: the counter excludes drafts.
 */
export function productListTotal(ctx: OrgContext, entityType: ProductEntityType, { unfiltered, rows }: ProductListTotalOpts): ListTotalSource {
  const organizationId = ctx.var.organization.id;
  if (!unfiltered || !readsWholeChannel(readGrants(accessFrom(ctx), entityType, organizationId), { organization: organizationId })) {
    return cappedTotal(ctx.var.db, rows);
  }
  return { kind: 'counter', getTotal: () => getOrganizationPublishedCount(ctx, { organizationId, entityType }) };
}

interface GetOrganizationPublishedCountOpts {
  organizationId: string;
  entityType: EntityType;
}

// Reads the organization's published `entityType` count from `channel_counters` (excludes drafts).
async function getOrganizationPublishedCount(ctx: DbContext, { organizationId, entityType }: GetOrganizationPublishedCountOpts) {
  const row = (await findChannelCounters(ctx, { channelIds: [organizationId] })).at(0);
  return Math.max(0, row?.counts[`${entityCountPrefix}${entityType}`] ?? 0);
}

/** Returns the unique viewer count for a product (0 if unviewed). */
export async function findProductViewCount(ctx: DbContext, { productId }: { productId: string }) {
  const query = ctx.var.db
    .select({ viewCount: productCountersTable.viewCount })
    .from(productCountersTable)
    .where(eq(productCountersTable.productId, productId))
    .limit(1);
  const [counters] = await executeNamed(query);
  return counters?.viewCount ?? 0;
}

/** Pair with {@link productViewCountJoin}. */
export const productViewCountSelect = () => sql<number>`coalesce(${productCountersTable.viewCount}, 0)`.as('view_count');

/** Join condition linking `product_counters` to a product id column. */
export const productViewCountJoin = (productIdColumn: AnyColumn) => eq(productCountersTable.productId, productIdColumn);

/** Finds the organizations whose last sync counter rebuild has a number above `generation`. */
export async function findOrganizationIdsRebuiltAfter(ctx: DbContext, generation: number): Promise<string[]> {
  const rows = await ctx.var.db
    .select({ organizationId: channelCountersTable.channelId })
    .from(channelCountersTable)
    .where(sql`(${channelCountersTable.counts} ->> ${generationKey})::bigint > ${generation}`);
  return rows.map((row) => row.organizationId);
}

interface FindNamedFileKeysOpts {
  organizationId: string;
  keys: string[];
  /** Counts the keys tombstones name too; existing rows alone otherwise. */
  includeTombstones?: boolean;
}

/** Returns the subset of `keys` still referenced by file tables in `organizationId`. */
export async function findNamedFileKeys(
  ctx: DbContext,
  { organizationId, keys, includeTombstones = false }: FindNamedFileKeysOpts,
): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  const inOrganization = sql`${sql.identifier(entityIdColumnName('organization'))} = ${organizationId}`;
  const namingWhere = includeTombstones ? inOrganization : sql`${inOrganization} AND deleted_at IS NULL`;
  const files = fileTables().map((table) => sql`SELECT keys FROM ${sql.identifier(table)} WHERE ${namingWhere}`);
  const { rows } = await ctx.var.db.execute<{ key: string }>(sql`
    SELECT DISTINCT variant.value AS key
    FROM (${sql.join(files, sql` UNION ALL `)}) AS file, jsonb_each_text(file.keys) AS variant
    WHERE variant.value IN ${keys}`);
  return new Set(rows.map((row) => row.key));
}

interface FindNamedImageKeysOpts {
  keys: string[];
  /** Scope of rows checked for image references: one user, one organization and its channels, or all rows. */
  holder: { userId: string } | { organizationId: string } | 'any';
}

/** Returns the subset of `keys` still referenced by image columns in `holder`, parsed like `publicKeyOf`. */
export async function findNamedImageKeys(ctx: DbContext, { keys, holder }: FindNamedImageKeysOpts): Promise<Set<string>> {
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
}
