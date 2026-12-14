// review:unreviewed

import { and, count, gt, inArray, isNull, or, type SQL, sql } from 'drizzle-orm';
import type { AnyPgTable, PgColumn } from 'drizzle-orm/pg-core';
import { type SeenTrackedProductType, seenWindowMs } from 'shared';
import type { DbContext } from '#/core/context';
import { hasDeletedAt } from '#/db/utils/audit-columns';
import { hasPublishedAt } from '#/db/utils/draft-rows';
import { homeChannelIdSql } from '#/db/utils/home-channel';
import { seenByTable } from '#/modules/seen/seen-by-db';
import { getEntityTable } from '#/tables';
import { isoDateAgo } from '#/utils/iso-date';
import { TimeSpan } from '#/utils/time-span';

/** The columns the seen queries read off a product table resolved at runtime. */
export interface SeenProductTable extends AnyPgTable {
  id: PgColumn;
  organizationId: PgColumn;
  createdAt: PgColumn;
}

/** Where the seen window starts now: a row older than `seenWindowMs`, the client's window too, is never unseen. */
export const seenWindowStart = () => isoDateAgo(new TimeSpan(seenWindowMs, 'ms'));

/** A row's recency for the seen window: publish time on draft-lifecycle tables, creation time elsewhere. */
export const seenRecencySql = (table: AnyPgTable & { createdAt: PgColumn }): SQL<string> =>
  hasPublishedAt(table) ? sql<string>`COALESCE(${table.publishedAt}, ${table.createdAt})` : sql<string>`${table.createdAt}`;

interface FindUnseenCountsByUserOpts {
  userId: string;
  /** Home channels to count; a channel's rows count only after its `cutoff`. */
  channels: { id: string; cutoff: string }[];
  productTypes: readonly SeenTrackedProductType[];
  /** Per type, the rows the caller reads (`listedProductsWhere`); a type without a filter counts nothing. */
  readableWhereByType: Partial<Record<SeenTrackedProductType, SQL>>;
}

/** Counts readable, live, unseen rows per home channel after its cutoff; `unseen-sync.ts` mirrors `seenRecencySql`. */
export const findUnseenCountsByUser = async (ctx: DbContext, { userId, channels, productTypes, readableWhereByType }: FindUnseenCountsByUserOpts) => {
  const rows: { channelId: string; productType: SeenTrackedProductType; unseenCount: number }[] = [];
  // `or()` of no channels admits every row.
  if (channels.length === 0) return rows;
  // Channels with the same cutoff, mostly the window start, share one condition.
  const cutoffGroups = [...Map.groupBy(channels, ({ cutoff }) => cutoff)].map(([cutoff, group]) => ({ cutoff, ids: group.map(({ id }) => id) }));

  for (const productType of productTypes) {
    const scopeWhere = readableWhereByType[productType];
    if (!scopeWhere) continue;
    const entityTable = getEntityTable(productType);
    const orgTable = entityTable as SeenProductTable;

    const channelIdColumn = homeChannelIdSql(productType, entityTable);
    const recency = seenRecencySql(orgTable);

    const filters = [
      or(...cutoffGroups.map(({ cutoff, ids }) => and(inArray(channelIdColumn, ids), gt(recency, cutoff)))),
      sql`NOT EXISTS (SELECT 1 FROM ${seenByTable} WHERE ${seenByTable.userId} = ${userId} AND ${seenByTable.productId} = ${orgTable.id})`,
      hasDeletedAt(entityTable) ? isNull(entityTable.deletedAt) : undefined,
      scopeWhere,
    ];

    const entityRows = await ctx.var.db
      .select({ channelId: channelIdColumn, productType: sql<SeenTrackedProductType>`${productType}`, unseenCount: count() })
      .from(entityTable)
      .where(and(...filters))
      .groupBy(channelIdColumn);

    rows.push(...entityRows);
  }

  return rows;
};

interface FindSeenCandidatesOpts {
  productType: SeenTrackedProductType;
  /** Which rows count: the caller's ids, organization, seen window and read grants. */
  where: SQL[];
}

/** The ids of the rows of `productType` the filters admit. */
export const findSeenCandidates = async (ctx: DbContext, { productType, where }: FindSeenCandidatesOpts) => {
  const table = getEntityTable(productType) as SeenProductTable;
  // The entity table is resolved at runtime, so its id column reads as unknown; every entity id is a string.
  const rows = await ctx.var.db
    .select({ id: table.id })
    .from(table)
    .where(and(...where));
  return rows.map(({ id }) => id as string);
};

interface InsertSeenByOpts {
  userId: string;
  productType: SeenTrackedProductType;
  productIds: string[];
}

/**
 * Records the rows as seen by the user and bumps the view count of each first view; returns how many were new.
 * Of two concurrent marks of one row, the primary key admits one: the other waits for it, then skips the row.
 */
export const insertSeenBy = async (ctx: DbContext, { userId, productType, productIds }: InsertSeenByOpts) => {
  // Sorted: two overlapping marks of one user wait on their rows in one order.
  const rows = productIds.toSorted().map((productId) => sql`(${userId}::uuid, ${productId}::uuid, ${productType})`);

  const result = await ctx.var.db.execute<{ new_count: number }>(sql`
    WITH inserted AS (
      INSERT INTO seen_by (user_id, product_id, product_type)
      VALUES ${sql.join(rows, sql`, `)}
      ON CONFLICT (user_id, product_id) DO NOTHING
      RETURNING product_id
    ),
    counters AS (
      INSERT INTO product_counters (product_id, product_type, view_count)
      SELECT product_id, ${productType}, 1
      FROM inserted
      ON CONFLICT (product_id) DO UPDATE SET
        view_count = product_counters.view_count + 1
    )
    SELECT count(*)::int AS new_count FROM inserted
  `);

  return Number(result.rows[0]?.new_count ?? 0);
};
