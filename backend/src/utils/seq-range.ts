import type { Column, SQL } from 'drizzle-orm';
import { asc, gt, gte, isNull, lte, sql } from 'drizzle-orm';
import { appConfig, hierarchy, type ProductEntityType, type SeqRange } from 'shared';

export type { SeqRange };

/** The range a product list query asks for; `productListQuerySchema` admits both bounds or neither, and `afterId` only with them. */
export const seqRangeOf = ({ afterSeq, untilSeq, afterId }: { afterSeq?: number; untilSeq?: number; afterId?: string }): SeqRange | undefined =>
  afterSeq === undefined || untilSeq === undefined ? undefined : { afterSeq, untilSeq, ...(afterId !== undefined && { afterId }) };

interface SyncedTable {
  id: Column;
  seq: Column;
  deletedAt: Column;
}

/**
 * The rows a product list reads, and their order. A range read keeps deleted rows so caches drop them, and orders by seq
 * then id so a capped page is a complete prefix of the range. A normal read hides deleted rows and leaves `orderBy` to
 * the list's own sort. AND each `where` term with the other filters: a bound inside an OR group bounds nothing.
 */
export function seqRangeRead(table: SyncedTable, range: SeqRange | undefined): { where: SQL[]; orderBy?: SQL[] } {
  if (!range) return { where: [isNull(table.deletedAt)] };
  const { afterSeq, untilSeq, afterId } = range;
  const after =
    afterId === undefined
      ? [gt(table.seq, afterSeq)]
      : // The OR alone bounds no scan of the (organization_id, seq) index
        [gte(table.seq, afterSeq), sql`(${table.seq} > ${afterSeq} or ${table.id} > ${afterId})`];
  return { where: [...after, lte(table.seq, untilSeq)], orderBy: [asc(table.seq), asc(table.id)] };
}

/**
 * The fields a tombstone keeps besides `deletedAt`: what a client reads of a deleted row to drop it from its caches and
 * unseen badges, with `publishedAt` only where the table has one. Content and writers stay out.
 */
export const tombstoneKeys = (entityType: ProductEntityType) => [
  'id',
  'seq',
  'createdAt',
  'publishedAt',
  ...hierarchy.getOrderedAncestors(entityType).map((ancestor) => appConfig.entityIdColumnKeys[ancestor]),
];

/**
 * A product list's rows as its response carries them (`productListResponseSchema`): a soft-deleted row, which only a
 * range read returns, becomes its tombstone, so a reader who never saw the row live learns only that it is gone.
 */
export function projectTombstones<T extends { deletedAt: string | null }>(entityType: ProductEntityType, rows: T[]) {
  const kept = new Set(tombstoneKeys(entityType));
  return rows.map((row) =>
    row.deletedAt === null ? row : { ...Object.fromEntries(Object.entries(row).filter(([key]) => kept.has(key))), deletedAt: row.deletedAt },
  );
}
