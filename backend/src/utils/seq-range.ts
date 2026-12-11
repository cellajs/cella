// review status:unreviewed

import type { Column, SQL } from 'drizzle-orm';
import { asc, gt, gte, isNull, lte, sql } from 'drizzle-orm';
import { appConfig, hierarchy, type ProductEntityType, type SeqRange } from 'shared';

export type { SeqRange };

/** A list query's range; `productListQuerySchema` admits both bounds or neither, and `afterId` only with both. */
export const seqRangeOf = ({ afterSeq, untilSeq, afterId }: { afterSeq?: number; untilSeq?: number; afterId?: string }): SeqRange | undefined =>
  afterSeq === undefined || untilSeq === undefined ? undefined : { afterSeq, untilSeq, ...(afterId !== undefined && { afterId }) };

interface SyncedTable {
  id: Column;
  seq: Column;
  deletedAt: Column;
}

/**
 * A range read keeps deleted rows for caches to drop, and orders by `seq` and `id`.
 * A capped page of a range read is then a whole prefix of the range.
 * AND each `where` term with the other filters: a bound inside an OR group bounds nothing.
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

/** A tombstone's fields besides `deletedAt`: what a client needs to drop the row; content and writers stay out. */
export const tombstoneKeys = (entityType: ProductEntityType) => [
  'id',
  'seq',
  'createdAt',
  'publishedAt',
  ...hierarchy.getOrderedAncestors(entityType).map((ancestor) => appConfig.entityIdColumnKeys[ancestor]),
];

/** Turns each soft-deleted row into its tombstone: a reader who never saw the row live learns only that it is gone. */
export function projectTombstones<T extends { deletedAt: string | null }>(entityType: ProductEntityType, rows: T[]) {
  const kept = new Set(tombstoneKeys(entityType));
  return rows.map((row) =>
    row.deletedAt === null ? row : { ...Object.fromEntries(Object.entries(row).filter(([key]) => kept.has(key))), deletedAt: row.deletedAt },
  );
}
