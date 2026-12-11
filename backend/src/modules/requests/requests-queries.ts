// review status:unreviewed

import type { z } from '@hono/zod-openapi';
import { and, count, eq, getColumns, inArray, isNull, sql } from 'drizzle-orm';
import type { DbContext } from '#/core/context';
import { exactTotal, resolveListTotal } from '#/db/utils/list-total';
import { writeTransaction } from '#/db/write-transaction';
import { type RequestModel, requestsTable } from '#/modules/requests/requests-db';
import type { requestListQuerySchema } from '#/modules/requests/requests-schema';
import { getIsoDate } from '#/utils/iso-date';
import { getOrderColumns } from '#/utils/order-column';
import { pick } from '#/utils/pick';
import { searchFilter } from '#/utils/sql';

/** Responses carry `emailedAt` only as `invited`. */
const { emailedAt, ...requestColumns } = getColumns(requestsTable);

const requestOrderColumns = pick(requestsTable, ['id', 'email', 'createdAt', 'kind']);

interface InsertRequestOpts {
  email: string;
  kind: RequestModel['kind'];
  message?: string | null;
}

/** Returns undefined for a duplicate waitlist or info request: same kind, same address in any case. */
export const insertRequest = async (ctx: DbContext, { email, kind, message }: InsertRequestOpts) => {
  const rows = await writeTransaction(ctx, (txCtx) =>
    txCtx.var.db.insert(requestsTable).values({ email, kind, message }).onConflictDoNothing().returning(requestColumns),
  );
  return rows.at(0);
};

interface FindRequestsPageOpts extends Pick<z.infer<typeof requestListQuerySchema>['orderBy'], 'sort' | 'order'> {
  /** Searches the address. */
  q?: string;
  limit: number;
  offset: number;
}

/** A page of requests with `invited`, and the total. */
export const findRequestsPage = async (ctx: DbContext, { q, sort, order, limit, offset }: FindRequestsPageOpts) => {
  const { db } = ctx.var;

  const filter = searchFilter([requestsTable.email], q);

  const orderBy = getOrderColumns({ sort, order, columns: requestOrderColumns, tieBreaker: requestsTable.id });

  const itemsQuery = db
    .select({ ...requestColumns, invited: sql<boolean>`${requestsTable.emailedAt} IS NOT NULL`.as('invited') })
    .from(requestsTable)
    .where(filter)
    .orderBy(...orderBy)
    .limit(limit)
    .offset(offset);

  return resolveListTotal(itemsQuery, exactTotal(db.select({ total: count() }).from(requestsTable).where(filter)));
};

/** Deletes requests by id. */
export const deleteRequestsByIds = async (ctx: DbContext, { ids }: { ids: string[] }) =>
  writeTransaction(ctx, (txCtx) => txCtx.var.db.delete(requestsTable).where(inArray(requestsTable.id, ids)).returning({ id: requestsTable.id }));

/** Stamps the address's waitlist request as emailed now; a request emailed before keeps its first time. */
export const stampWaitlistRequestEmailed = async (ctx: DbContext, { email }: { email: string }) =>
  writeTransaction(ctx, (txCtx) =>
    txCtx.var.db
      .update(requestsTable)
      .set({ emailedAt: getIsoDate() })
      .where(and(eq(requestsTable.email, email), eq(requestsTable.kind, 'waitlist'), isNull(requestsTable.emailedAt))),
  );
