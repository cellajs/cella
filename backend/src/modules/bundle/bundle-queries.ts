// review status:unreviewed

import type { z } from '@hono/zod-openapi';
import { and, count, eq, isNull, type SQL } from 'drizzle-orm';
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';
import type { ActorContext, DbContext } from '#/core/context';
import { exactTotal, type ListTotalSource, resolveListTotal } from '#/db/utils/list-total';
import { servedColumns } from '#/db/utils/served-columns';
import { bundlesTable, type InsertBundleModel } from '#/modules/bundle/bundle-db';
import type { bundleListQuerySchema } from '#/modules/bundle/bundle-schema';
import { getOrderColumns } from '#/utils/order-column';
import { pick } from '#/utils/pick';
import { type SeqRange, seqRangeRead } from '#/utils/seq-range';
import { searchFilter } from '#/utils/sql';

/** Inserts the bundle and returns it; empty when a row with its id exists. */
export const insertBundle = async (ctx: DbContext, bundle: InsertBundleModel) =>
  ctx.var.db.insert(bundlesTable).values(bundle).onConflictDoNothing().returning();

/** The live bundle with its secret column, locked until the enclosing transaction ends; access is not checked. */
export const lockBundle = async (ctx: DbContext, { id, tenantId, organizationId }: { id: string; tenantId: string; organizationId: string }) => {
  const rows = await ctx.var.db
    .select()
    .from(bundlesTable)
    .where(
      and(
        eq(bundlesTable.id, id),
        eq(bundlesTable.tenantId, tenantId),
        eq(bundlesTable.organizationId, organizationId),
        isNull(bundlesTable.deletedAt),
      ),
    )
    .for('no key update');
  return rows.at(0);
};

/** A bundle's secret column and zip location; a deleted bundle only in a transaction that reads deleted rows. */
export const findBundleStorage = async (ctx: DbContext, { id, organizationId }: { id: string; organizationId: string }) => {
  const rows = await ctx.var.db
    .select(pick(bundlesTable, ['assemblies', 'bucketName', 'keys', 'deletedAt']))
    .from(bundlesTable)
    .where(and(eq(bundlesTable.id, id), eq(bundlesTable.organizationId, organizationId)));
  return rows.at(0);
};

/** How many live bundles `createdBy` holds in the request's tenant. */
export const countLiveBundlesOf = async (ctx: ActorContext, createdBy: string) => {
  const [row] = await ctx.var.db
    .select({ total: count() })
    .from(bundlesTable)
    .where(and(eq(bundlesTable.tenantId, ctx.var.tenantId), eq(bundlesTable.createdBy, createdBy), isNull(bundlesTable.deletedAt)));
  return row?.total ?? 0;
};

/**
 * Writes `values` to the bundle the enclosing transaction holds locked; undefined when `where` holds for no row.
 * The row comes back whole, secret column included: pass it through `servedRow` before it answers.
 */
export const updateBundle = async (
  ctx: DbContext,
  { id, values, where }: { id: string; values: PgUpdateSetSource<typeof bundlesTable>; where?: SQL },
) => {
  const rows = await ctx.var.db
    .update(bundlesTable)
    .set(values)
    .where(and(eq(bundlesTable.id, id), where))
    .returning();
  return rows.at(0);
};

const bundleOrderColumns = pick(bundlesTable, ['name', 'createdAt']);

interface FindBundlesPageOpts extends Pick<z.infer<typeof bundleListQuerySchema>['orderBy'], 'sort' | 'order'> {
  /** The request's organization and the caller's read grants (`listedProductsWhere`), with the list's own filters. */
  filters: SQL[];
  q?: string;
  limit: number;
  offset: number;
  range?: SeqRange;
}

/** A page of bundles as served. */
export const findBundlesPage = async (ctx: ActorContext, opts: FindBundlesPageOpts) => {
  const { db } = ctx.var;
  const { q, sort, order, limit, offset, range } = opts;
  const rangeRead = seqRangeRead(bundlesTable, range);
  const filters = [...opts.filters, ...rangeRead.where];
  const search = searchFilter([bundlesTable.name, bundlesTable.keywords], q);
  if (search) filters.push(search);

  const orderBy = rangeRead.orderBy ?? getOrderColumns({ sort, order, columns: bundleOrderColumns, tieBreaker: bundlesTable.id });
  const whereClause = and(...filters);
  const itemsQuery = db
    .select(servedColumns(bundlesTable))
    .from(bundlesTable)
    .where(whereClause)
    .orderBy(...orderBy)
    .limit(limit)
    .offset(offset);

  const totalSource: ListTotalSource = range
    ? { kind: 'pageLength' }
    : exactTotal(db.select({ total: count() }).from(bundlesTable).where(whereClause));
  return resolveListTotal(itemsQuery, totalSource);
};
