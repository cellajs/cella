import type { z } from '@hono/zod-openapi';
import { and, count, eq, getTableName, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import type { PgColumn, PgTable, PgUpdateSetSource } from 'drizzle-orm/pg-core';
import { appConfig, entityIdColumnName, hierarchy } from 'shared';
import type { ActorContext, DbContext } from '#/core/context';
import { preconditionWhere } from '#/core/preconditions';
import { channelTables } from '#/db/channel-tables.app';
import { imageColumns } from '#/db/storage-columns';
import { homeChannelOf } from '#/db/utils/home-channel';
import { exactTotal, type ListTotalSource, resolveListTotal } from '#/db/utils/list-total';
import { homeChannelId } from '#/db/utils/number-column';
import { publishedRowsPredicate } from '#/db/utils/published-predicate';
import { requestScopeWhere } from '#/db/utils/request-scope';
import { servedColumns } from '#/db/utils/served-columns';
import { updateStamps } from '#/db/utils/stamps';
import { attachmentsTable, type InsertAttachmentModel } from '#/modules/attachment/attachment-db';
import type { attachmentListQuerySchema } from '#/modules/attachment/attachment-schema';
import { getOrganizationPublishedCount, productViewCountJoin, productViewCountSelect } from '#/modules/entities/entities-queries';
import { productCountersTable } from '#/modules/entities/product-counters-db';
import { publiclyServedTenant } from '#/modules/tenants/tenants-queries';
import { usersTable } from '#/modules/user/user-db';
import { getEntityTable } from '#/tables';
import { getOrderColumns } from '#/utils/order-column';
import { pick } from '#/utils/pick';
import { type SeqRange, seqRangeRead } from '#/utils/seq-range';
import { searchFilter } from '#/utils/sql';

// Every attachment read and write below carries the request's tenant + organization predicate, so the result is the
// same with RLS bypassed; the RLS transaction wrappers stay the backstop.

/** Inserts the rows and returns those it inserted: a row whose id exists is skipped and absent from the result. */
export const insertAttachments = async (ctx: DbContext, { attachments }: { attachments: InsertAttachmentModel[] }) =>
  ctx.var.db.insert(attachmentsTable).values(attachments).onConflictDoNothing().returning();

/**
 * Writes `values` to the attachment within the request's tenant and organization; undefined when no such row exists,
 * or when a write moved it past the request's preconditions (`preconditionWhere`).
 */
export const updateAttachment = async (ctx: ActorContext, { id, values }: { id: string; values: PgUpdateSetSource<typeof attachmentsTable> }) => {
  const [updated] = await ctx.var.db
    .update(attachmentsTable)
    .set(values)
    .where(and(eq(attachmentsTable.id, id), requestScopeWhere(ctx, attachmentsTable), preconditionWhere(ctx, attachmentsTable)))
    .returning();
  return updated;
};

/** Unknown, deleted and out-of-scope ids are absent; the caller treats absence as rejection. */
export const findAttachmentsByIds = async (ctx: ActorContext, { ids }: { ids: string[] }) =>
  ctx.var.db
    .select()
    .from(attachmentsTable)
    .where(and(inArray(attachmentsTable.id, ids), requestScopeWhere(ctx, attachmentsTable), isNull(attachmentsTable.deletedAt)));

/** `findAttachmentsByIds` for a read without a request scope, such as a visitor's: the scope comes as arguments. */
export const findLiveAttachmentsIn = async (
  ctx: DbContext,
  { ids, tenantId, organizationId }: { ids: string[]; tenantId: string; organizationId: string },
) =>
  ctx.var.db
    .select()
    .from(attachmentsTable)
    .where(
      and(
        inArray(attachmentsTable.id, ids),
        eq(attachmentsTable.tenantId, tenantId),
        eq(attachmentsTable.organizationId, organizationId),
        isNull(attachmentsTable.deletedAt),
      ),
    );

const attachmentOrderColumns = pick(attachmentsTable, ['name', 'createdAt', 'contentType']);

interface FindAttachmentsPaginatedOpts extends Pick<z.infer<typeof attachmentListQuerySchema>['orderBy'], 'sort' | 'order'> {
  organizationId: string;
  /** The caller's request scope and read scope, from guarded context and the permission layer. */
  filters: SQL[];
  /** The read scope is the whole organization, so an unfiltered total can come from the counter. */
  orgWide: boolean;
  /** Counts the rows for the total even where the counter could stand in. */
  exactTotal?: boolean;
  q?: string;
  limit: number;
  offset: number;
  /** A range read for sync (`seqRangeRead`). */
  range?: SeqRange;
}

/**
 * A page of attachments with their audit users and view counts. Normal reads hide deleted rows and every read hides
 * unpublished drafts; a range read passes deleted rows through so caches can drop them. The total is the page length
 * for a range read, the `e:c:attachment` counter for an org-wide read without search or `exactTotal`, else a COUNT.
 */
export const findAttachmentsPaginated = async (ctx: ActorContext, opts: FindAttachmentsPaginatedOpts) => {
  const { db } = ctx.var;
  const { organizationId, orgWide, exactTotal: exactAsked, q, sort, order, limit, offset, range } = opts;
  const rangeRead = seqRangeRead(attachmentsTable, range);
  const filters = [...opts.filters, ...rangeRead.where];

  // Drafts stay out for their uploader too: one range answer serves every reader. Undefined for a table without drafts.
  const publishedOnly = publishedRowsPredicate(attachmentsTable);
  if (publishedOnly) filters.push(publishedOnly);

  const search = searchFilter([attachmentsTable.name, attachmentsTable.filename, attachmentsTable.contentType, attachmentsTable.keywords], q);
  if (search) filters.push(search);

  const orderBy = rangeRead.orderBy ?? getOrderColumns({ sort, order, columns: attachmentOrderColumns, tieBreaker: attachmentsTable.id });

  const whereClause = and(...filters);

  const itemsQuery = db
    .select({ ...servedColumns(attachmentsTable), viewCount: productViewCountSelect() })
    .from(attachmentsTable)
    .leftJoin(productCountersTable, productViewCountJoin(attachmentsTable.id))
    .where(whereClause)
    .orderBy(...orderBy)
    .limit(limit)
    .offset(offset);

  const totalSource: ListTotalSource = range
    ? { kind: 'pageLength' }
    : orgWide && !exactAsked && !search
      ? { kind: 'counter', getTotal: () => getOrganizationPublishedCount(ctx, { organizationId, entityType: 'attachment' }) }
      : exactTotal(db.select({ total: count() }).from(attachmentsTable).where(whereClause));

  return resolveListTotal(itemsQuery, totalSource);
};

interface FindLiveAttachmentKeysOpts {
  tenantId: string;
  /** Storage keys to look for among the attachments' variants. */
  keys: string[];
}

/** The keys among `keys` that a live attachment of the tenant still names. */
export const findLiveAttachmentKeys = async (ctx: DbContext, { tenantId, keys }: FindLiveAttachmentKeysOpts): Promise<Set<string>> => {
  if (keys.length === 0) return new Set();
  const { rows } = await ctx.var.db.execute<{ key: string }>(sql`
    SELECT DISTINCT variant.value AS key
    FROM ${attachmentsTable}, jsonb_each_text(${attachmentsTable.keys}) AS variant
    WHERE ${attachmentsTable.tenantId} = ${tenantId} AND ${attachmentsTable.deletedAt} IS NULL AND variant.value IN ${keys}`);
  return new Set(rows.map((row) => row.key));
};

interface FindNamedImageKeysOpts {
  /** Storage keys to look for among the image URLs. */
  keys: string[];
  /** Whose rows can still name a key: the user's own row, or the organization's and its channels' rows. */
  holder: { userId: string } | { organizationId: string };
}

/**
 * The keys among `keys` that an image column of the holder's own rows still names, read off its URL as `publicKeyOf`
 * reads it. An image column takes any URL on the public CDN, but only the holder's rows keep its upload: a row of
 * another user, organization or tenant that names it neither keeps it stored nor lets it go.
 */
export const findNamedImageKeys = async (ctx: DbContext, { keys, holder }: FindNamedImageKeysOpts): Promise<Set<string>> => {
  if (keys.length === 0) return new Set();
  const base = `${appConfig.s3.publicCDNUrl}/`;
  const scopes =
    'userId' in holder
      ? [{ table: getTableName(usersTable), column: 'id', id: holder.userId }]
      : Object.entries(channelTables).map(([type, table]) => ({
          table: getTableName(table()),
          column: type === 'organization' ? 'id' : entityIdColumnName('organization'),
          id: holder.organizationId,
        }));
  const urls = scopes.flatMap(({ table, column, id }) =>
    imageColumns.map(
      (imageColumn) => sql`SELECT ${sql.identifier(imageColumn)} AS url FROM ${sql.identifier(table)} WHERE ${sql.identifier(column)} = ${id}`,
    ),
  );
  const keyOfUrl = sql`ltrim(substr(image.url, ${base.length + 1}::int), '/')`;
  const { rows } = await ctx.var.db.execute<{ key: string }>(sql`
    SELECT DISTINCT ${keyOfUrl} AS key
    FROM (${sql.join(urls, sql` UNION ALL `)}) AS image
    WHERE starts_with(image.url, ${base}) AND ${keyOfUrl} IN ${keys}`);
  return new Set(rows.map((row) => row.key));
};

/** The live attachment a share link names, by its number in its home channel or by id, with no request scope. */
export const findLinkedAttachment = async (ctx: DbContext, ref: { channelId: string; number: number } | { id: string }) => {
  const named =
    'id' in ref
      ? eq(attachmentsTable.id, ref.id)
      : and(sql`${homeChannelId(attachmentsTable, 'attachment')} = ${ref.channelId}`, eq(attachmentsTable.number, ref.number));
  const [attachment] = await ctx.var.db
    .select()
    .from(attachmentsTable)
    .where(and(named, isNull(attachmentsTable.deletedAt), publiclyServedTenant(attachmentsTable.tenantId)))
    .limit(1);
  return attachment;
};

/**
 * Publishes the drafts among `ids` that the actor uploaded, for a host write that puts them in a published document. A
 * server-driven write: it keeps the stored stx. Returns the rows as they were and as they are, for `attachment.updated`.
 */
export const publishDraftAttachments = async (ctx: ActorContext, { ids, now }: { ids: string[]; now: string }) => {
  if (ids.length === 0) return { before: [], after: [] };
  const { db } = ctx.var;
  const ownDrafts = and(
    inArray(attachmentsTable.id, ids),
    isNull(attachmentsTable.publishedAt),
    isNull(attachmentsTable.deletedAt),
    eq(attachmentsTable.createdBy, ctx.var.actor.id),
    requestScopeWhere(ctx, attachmentsTable, 'attachment'),
  );

  const locked = await db.select().from(attachmentsTable).where(ownDrafts).for('no key update');
  if (locked.length === 0) return { before: [], after: [] };
  const lockedById = new Map(locked.map((row) => [row.id, row]));

  const after = await db
    .update(attachmentsTable)
    .set({ publishedAt: now, ...updateStamps(ctx.var.actor.id, now) })
    .where(inArray(attachmentsTable.id, [...lockedById.keys()]))
    .returning();
  // Every updated row was locked above, so pairing by id keeps the two lists aligned.
  return { before: after.flatMap((row) => lockedById.get(row.id) ?? []), after };
};

const ownedBy = appConfig.productEmbeddings.find(
  ({ embeddedProductType, lifecycle }) => embeddedProductType === 'attachment' && lifecycle === 'owned',
);

/** The live row an owned embedding keeps the file in, with its home channel: the file stays behind when its host moves. */
export const findAttachmentHost = async (ctx: DbContext, { id, organizationId }: { id: string; organizationId: string }) => {
  if (!ownedBy) return undefined;
  const host = getEntityTable(ownedBy.hostProductType) as unknown as PgTable &
    Record<'id' | 'organizationId' | 'deletedAt', PgColumn> &
    Record<string, PgColumn>;
  const idKeys = [
    'id',
    'organizationId',
    ...hierarchy.getOrderedAncestors(ownedBy.hostProductType).map((type) => appConfig.entityIdColumnKeys[type]),
  ];
  const [row] = await ctx.var.db
    .select(Object.fromEntries(idKeys.map((key) => [key, host[key]])))
    .from(host)
    .where(and(eq(host.organizationId, organizationId), isNull(host.deletedAt), sql`${id} = any(${host[ownedBy.hostColumn]})`))
    .limit(1);
  if (!row) return undefined;
  const ids = row as Record<string, string> & { id: string; organizationId: string };
  return { id: ids.id, home: homeChannelOf(ownedBy.hostProductType, ids) };
};
