// review:unreviewed

import { and, count, eq, inArray, isNull, or, type SQL, sql } from 'drizzle-orm';
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';
import { type AttachmentKind, fileKindMatches, fileKindNames, fileKindOf, linkContentType, textFileTypes } from 'shared/file-kind';
import type { ActorContext, DbContext, OrganizationIdContext, OrgContext } from '#/core/context';
import { type ListTotalSource, resolveListTotal } from '#/db/utils/list-total';
import { requestOrganizationWhere } from '#/db/utils/request-organization';
import { servedColumns } from '#/db/utils/served-columns';
import { updateStamps } from '#/db/utils/stamps';
import { attachmentsTable, type InsertAttachmentModel } from '#/modules/attachment/attachment-db';
import type { attachmentListQuerySchema } from '#/modules/attachment/attachment-schema';
import { productListTotal, productViewCountJoin, productViewCountSelect } from '#/modules/entities/entities-queries';
import { productCountersTable } from '#/modules/entities/product-counters-db';
import type { OrderBy } from '#/schemas/common-schemas';
import { getOrderColumns } from '#/utils/order-column';
import { pick } from '#/utils/pick';
import { type SeqRange, seqRangeFetch } from '#/utils/seq-range';
import { searchWhere } from '#/utils/text-search-where';

// Each attachment read and update below filters on the tenant in code: the rows are the same with RLS bypassed.

/** Inserts the rows and returns those it inserted: a row whose id exists is skipped and absent from the result. */
export const insertAttachments = async (ctx: DbContext, { attachments }: { attachments: InsertAttachmentModel[] }) =>
  ctx.var.db.insert(attachmentsTable).values(attachments).onConflictDoNothing({ target: attachmentsTable.id }).returning();

/**
 * Writes `values` to the attachment in the request's tenant and organization.
 * @returns Undefined when no such row exists.
 */
export const updateAttachment = async (ctx: ActorContext, { id, values }: { id: string; values: PgUpdateSetSource<typeof attachmentsTable> }) => {
  const rows = await ctx.var.db
    .update(attachmentsTable)
    .set(values)
    .where(and(eq(attachmentsTable.id, id), requestOrganizationWhere(ctx, attachmentsTable)))
    .returning();
  return rows.at(0);
};

/** The existing attachments among `ids` in the context's organization; any other id is absent from the result. */
export const findAttachmentsByIds = async (ctx: DbContext & OrganizationIdContext, { ids }: { ids: string[] }) =>
  ctx.var.db
    .select()
    .from(attachmentsTable)
    .where(and(inArray(attachmentsTable.id, ids), requestOrganizationWhere(ctx, attachmentsTable), isNull(attachmentsTable.deletedAt)));

const attachmentOrderColumns = pick(attachmentsTable, ['name', 'createdAt', 'contentType']);

// The extension as `splitFileName` reads it: what follows the last dot, unless that dot starts the name.
const extensionSql = sql<string>`lower(substring(${attachmentsTable.filename} from '.\\.([^.]*)$'))`;

const textExtensionsOf = (kind: AttachmentKind) => Object.keys(textFileTypes).filter((extension) => fileKindOf(textFileTypes[extension]) === kind);

/** A row's kind as `attachmentKindOf` gives it, from the tables that function reads. */
const attachmentKindSql = sql.join(
  [
    sql`case when ${eq(attachmentsTable.contentType, linkContentType)} then 'link'`,
    ...fileKindNames.flatMap((kind) => {
      const extensions = textExtensionsOf(kind);
      return extensions.length ? [sql`when ${inArray(extensionSql, extensions)} then ${kind}`] : [];
    }),
    ...fileKindMatches.map(
      ([kind, parts]) => sql`when ${or(...parts.map((part) => sql`strpos(${attachmentsTable.contentType}, ${part}) > 0`))} then ${kind}`,
    ),
    sql`else 'file' end`,
  ],
  sql` `,
);

/** Admits the rows of `kinds`, which widen each other. */
export const attachmentKindsWhere = (kinds: AttachmentKind[]) => inArray(attachmentKindSql, kinds);

interface FindAttachmentsPageOpts extends OrderBy<typeof attachmentListQuerySchema> {
  /** The request's organization and the caller's read grants (`listedProductsWhere`), with the list's own filters. */
  filters: SQL[];
  /** `filters` holds no filter of the list's own: an unfiltered total can come from the counter. */
  unfiltered: boolean;
  q?: string;
  limit: number;
  offset: number;
  range?: SeqRange;
}

/** A page of the rows `filters` admit, with view counts; a range fetch also returns deleted rows, for caches to drop. */
export const findAttachmentsPage = async (ctx: OrgContext, opts: FindAttachmentsPageOpts) => {
  const { db } = ctx.var;
  const { unfiltered, q, field, direction, limit, offset, range } = opts;
  const rangeFetch = seqRangeFetch(attachmentsTable, range);
  const filters = [...opts.filters, ...rangeFetch.where];

  const search = searchWhere([attachmentsTable.name, attachmentsTable.filename, attachmentsTable.contentType, attachmentsTable.keywords], q);
  if (search) filters.push(search);

  const orderBy = rangeFetch.orderBy ?? getOrderColumns({ field, direction, columns: attachmentOrderColumns, tieBreaker: attachmentsTable.id });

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
    : productListTotal(ctx, 'attachment', {
        unfiltered: unfiltered && !search,
        countQuery: db.select({ total: count() }).from(attachmentsTable).where(whereClause),
      });

  return resolveListTotal(itemsQuery, totalSource, { limit, offset });
};

/** Publishes the drafts among `ids` that the actor uploaded. The stored `stx` stays: this is a server-driven write. */
export const publishDraftAttachments = async (ctx: ActorContext, { ids, now }: { ids: string[]; now: string }) => {
  if (ids.length === 0) return { before: [], after: [] };
  const { db } = ctx.var;
  const ownDrafts = and(
    inArray(attachmentsTable.id, ids),
    isNull(attachmentsTable.publishedAt),
    isNull(attachmentsTable.deletedAt),
    eq(attachmentsTable.createdBy, ctx.var.actor.id),
    requestOrganizationWhere(ctx, attachmentsTable, 'attachment'),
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
