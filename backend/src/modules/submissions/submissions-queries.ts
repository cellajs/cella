// review:unreviewed

import { and, count, eq, getColumns, inArray, isNotNull, isNull, notExists, sql } from 'drizzle-orm';
import type { DbContext } from '#/core/context';
import type { UserId } from '#/db/utils/ids';
import { exactTotal, resolveListTotal } from '#/db/utils/list-total';
import { writeTransaction } from '#/db/write-transaction';
import { type SubmissionModel, submissionsTable } from '#/modules/submissions/submissions-db';
import type { submissionListQuerySchema } from '#/modules/submissions/submissions-schema';
import { emailsTable } from '#/modules/user/emails-db';
import type { OrderBy } from '#/schemas/common-schemas';
import { getIsoDate } from '#/utils/iso-date';
import { getOrderColumns } from '#/utils/order-column';
import { pick } from '#/utils/pick';
import { searchWhere } from '#/utils/text-search-where';

/** Responses carry `emailedAt` only as `invited`, and no approval. */
const { emailedAt, approvedAt, approvedBy, ...submissionColumns } = getColumns(submissionsTable);

const submissionOrderColumns = pick(submissionsTable, ['id', 'email', 'createdAt', 'kind']);

interface InsertSubmissionOpts {
  email: string;
  kind: SubmissionModel['kind'];
  message?: string | null;
}

/** Returns undefined for a duplicate waitlist or info submission: same kind, same address in any case. */
export const insertSubmission = async (ctx: DbContext, { email, kind, message }: InsertSubmissionOpts) => {
  const rows = await writeTransaction(ctx, (txCtx) =>
    txCtx.var.db.insert(submissionsTable).values({ email, kind, message }).onConflictDoNothing().returning(submissionColumns),
  );
  return rows.at(0);
};

interface FindSubmissionsPageOpts extends OrderBy<typeof submissionListQuerySchema> {
  /** Searches the address. */
  q?: string;
  limit: number;
  offset: number;
}

/** A page of submissions with `invited`, and the total. */
export const findSubmissionsPage = async (ctx: DbContext, { q, field, direction, limit, offset }: FindSubmissionsPageOpts) => {
  const { db } = ctx.var;

  const filter = searchWhere([submissionsTable.email], q);

  const orderBy = getOrderColumns({ field, direction, columns: submissionOrderColumns, tieBreaker: submissionsTable.id });

  const itemsQuery = db
    .select({ ...submissionColumns, invited: sql<boolean>`${submissionsTable.emailedAt} IS NOT NULL`.as('invited') })
    .from(submissionsTable)
    .where(filter)
    .orderBy(...orderBy)
    .limit(limit)
    .offset(offset);

  return resolveListTotal(itemsQuery, exactTotal(db.select({ total: count() }).from(submissionsTable).where(filter)), { limit, offset });
};

/** Deletes submissions by id. */
export const deleteSubmissionsByIds = async (ctx: DbContext, { ids }: { ids: string[] }) =>
  writeTransaction(ctx, (txCtx) =>
    txCtx.var.db.delete(submissionsTable).where(inArray(submissionsTable.id, ids)).returning({ id: submissionsTable.id }),
  );

/** Stamps the address's waitlist submission as emailed now; a submission emailed before keeps its first time. */
export const stampWaitlistSubmissionEmailed = async (ctx: DbContext, { email }: { email: string }) =>
  writeTransaction(ctx, (txCtx) =>
    txCtx.var.db
      .update(submissionsTable)
      .set({ emailedAt: getIsoDate() })
      .where(and(eq(submissionsTable.email, email), eq(submissionsTable.kind, 'waitlist'), isNull(submissionsTable.emailedAt))),
  );

interface ApproveWaitlistSubmissionsOpts {
  ids: string[];
  approvedBy: UserId;
}

/** Approves the waitlist submissions among `ids` that no one approved yet and whose address no account has proven. */
export const approveWaitlistSubmissions = async (ctx: DbContext, { ids, approvedBy }: ApproveWaitlistSubmissionsOpts) => {
  const now = getIsoDate();
  const provenAddress = ctx.var.db.select({ email: emailsTable.email }).from(emailsTable).where(eq(emailsTable.email, submissionsTable.email));

  return writeTransaction(ctx, (txCtx) =>
    txCtx.var.db
      .update(submissionsTable)
      .set({ approvedAt: now, approvedBy, emailedAt: sql`coalesce(${submissionsTable.emailedAt}, ${now})` })
      .where(
        and(inArray(submissionsTable.id, ids), eq(submissionsTable.kind, 'waitlist'), isNull(submissionsTable.approvedAt), notExists(provenAddress)),
      )
      .returning({ id: submissionsTable.id, email: submissionsTable.email }),
  );
};

/** Whether a system admin approved the address's waitlist submission. */
export const hasApprovedWaitlistSubmission = async (ctx: DbContext, { email }: { email: string }) => {
  const rows = await ctx.var.db
    .select({ id: submissionsTable.id })
    .from(submissionsTable)
    .where(and(eq(submissionsTable.email, email), eq(submissionsTable.kind, 'waitlist'), isNotNull(submissionsTable.approvedAt)))
    .limit(1);
  return rows.length > 0;
};
