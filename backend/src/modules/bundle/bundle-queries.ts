import type { z } from '@hono/zod-openapi';
import { and, count, eq, isNull, type SQL } from 'drizzle-orm';
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';
import type { ActorContext, DbContext } from '#/core/context';
import { exactTotal, type ListTotalSource, resolveListTotal } from '#/db/utils/list-total';
import { servedColumns } from '#/db/utils/served-columns';
import { type BundleModel, bundlesTable, type InsertBundleModel } from '#/modules/bundle/bundle-db';
import type { bundleListQuerySchema } from '#/modules/bundle/bundle-schema';
import { getOrderColumns } from '#/utils/order-column';
import { pick } from '#/utils/pick';
import { type SeqRange, seqRangeRead } from '#/utils/seq-range';
import { searchFilter } from '#/utils/sql';

/** A bundle row as a response may carry it: without its Assembly details. */
export const withoutAssemblies = <T extends Pick<BundleModel, 'assemblies'>>({ assemblies: _assemblies, ...row }: T) => row;

/** Inserts the bundle and returns it; empty when a row with its id exists. */
export const insertBundle = async (ctx: DbContext, bundle: InsertBundleModel) =>
  ctx.var.db.insert(bundlesTable).values(bundle).onConflictDoNothing().returning();

/** The live bundle by id, its secret column included, locked until the caller's transaction ends; it checks no access. */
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

/** A bundle's secret column and where its zips are, unlocked; a deleted one only in a transaction that reads deleted rows. */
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
 * Writes `values` to the bundle, which the caller holds locked, and returns it whole: strip it (`withoutAssemblies`)
 * before it answers. Undefined when `where` (a request's `preconditionWhere`) holds for no row.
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

interface FindBundlesPaginatedOpts extends Pick<z.infer<typeof bundleListQuerySchema>['orderBy'], 'sort' | 'order'> {
  /** The caller's request scope and read scope, from guarded context and the permission layer. */
  filters: SQL[];
  q?: string;
  limit: number;
  offset: number;
  range?: SeqRange;
}

/** A page of bundles without their secret column. The total is the page length for a range read, else a COUNT. */
export const findBundlesPaginated = async (ctx: ActorContext, opts: FindBundlesPaginatedOpts) => {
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
