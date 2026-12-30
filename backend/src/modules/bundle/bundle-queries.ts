// review:unreviewed

import { and, count, eq, isNull } from 'drizzle-orm';
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';
import type { ActorContext, DbContext, OrgContext } from '#/core/context';
import { resolveListTotal } from '#/db/utils/list-total';
import { servedColumns } from '#/db/utils/served-columns';
import { bundlesTable, type InsertBundleModel } from '#/modules/bundle/bundle-db';
import type { bundleListQuerySchema } from '#/modules/bundle/bundle-schema';
import { type ProductPageOpts, productListTotal } from '#/modules/entities/entities-queries';
import { getOrderColumns } from '#/utils/order-column';
import { pick } from '#/utils/pick';
import { seqRangeFetch } from '#/utils/seq-range';
import { searchWhere } from '#/utils/text-search-where';

/** Inserts the bundle and returns it; empty when a row with its id exists. */
export const insertBundle = async (ctx: DbContext, bundle: InsertBundleModel) =>
  ctx.var.db.insert(bundlesTable).values(bundle).onConflictDoNothing({ target: bundlesTable.id }).returning();

/** The existing bundle with its secret column, locked until the enclosing transaction ends; access is not checked. */
export async function lockBundle(ctx: DbContext, { id, organizationId }: { id: string; organizationId: string }) {
  const rows = await ctx.var.db
    .select()
    .from(bundlesTable)
    .where(and(eq(bundlesTable.id, id), eq(bundlesTable.organizationId, organizationId), isNull(bundlesTable.deletedAt)))
    .for('no key update');
  return rows.at(0);
}

/** A bundle's secret column and zip location, a deleted bundle's too. */
export async function findBundleStorage(ctx: DbContext, { id, organizationId }: { id: string; organizationId: string }) {
  const rows = await ctx.var.db
    .select(pick(bundlesTable, ['assemblies', 'bucketName', 'keys', 'deletedAt']))
    .from(bundlesTable)
    .where(and(eq(bundlesTable.id, id), eq(bundlesTable.organizationId, organizationId)));
  return rows.at(0);
}

/** How many existing bundles `createdBy` holds in the request's tenant. */
export async function countExistingBundlesOf(ctx: ActorContext, createdBy: string) {
  const [row] = await ctx.var.db
    .select({ total: count() })
    .from(bundlesTable)
    .where(and(eq(bundlesTable.organizationId, ctx.var.organizationId), eq(bundlesTable.createdBy, createdBy), isNull(bundlesTable.deletedAt)));
  return row?.total ?? 0;
}

/**
 * Writes `values` to the bundle the enclosing transaction holds locked; undefined when no row has `id`.
 * The row comes back whole, secret column included: pass it through `servedRow` before it goes into a response.
 */
export async function updateBundle(ctx: DbContext, { id, values }: { id: string; values: PgUpdateSetSource<typeof bundlesTable> }) {
  const rows = await ctx.var.db.update(bundlesTable).set(values).where(eq(bundlesTable.id, id)).returning();
  return rows.at(0);
}

const bundleOrderColumns = pick(bundlesTable, ['name', 'createdAt']);

/** A page of the `listed` bundles `filters` admit; a range fetch also returns deleted rows, for caches to drop. */
export async function findBundlesPage(ctx: OrgContext, opts: ProductPageOpts<typeof bundleListQuerySchema>) {
  const { db } = ctx.var;
  const { listed, filters, q, field, direction, limit, offset, range } = opts;
  const rangeFetch = seqRangeFetch(bundlesTable, range);
  const search = searchWhere([bundlesTable.name], q);
  const whereClause = and(listed, ...filters, search, ...rangeFetch.where);

  const orderBy = rangeFetch.orderBy ?? getOrderColumns({ field, direction, columns: bundleOrderColumns, tieBreaker: bundlesTable.id });

  const itemsQuery = db
    .select(servedColumns(bundlesTable))
    .from(bundlesTable)
    .where(whereClause)
    .orderBy(...orderBy)
    .limit(limit)
    .offset(offset);

  const totalSource = productListTotal(ctx, 'bundle', {
    unfiltered: !filters.length && !search,
    rows: db.select({ id: bundlesTable.id }).from(bundlesTable).where(whereClause),
  });

  return resolveListTotal(itemsQuery, totalSource, { limit, offset, range });
}
