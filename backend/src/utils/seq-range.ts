// review:unreviewed

import type { Column, SQL } from 'drizzle-orm';
import { asc, gt, isNull, lte } from 'drizzle-orm';
import { appConfig, hierarchy, type ProductEntityType, type SeqRange } from 'shared';

export type { SeqRange };

/** A list query's range; `productListQuerySchema` admits both bounds or neither. */
export const seqRangeOf = ({ afterSeq, untilSeq }: { afterSeq?: number; untilSeq?: number }): SeqRange | undefined =>
  afterSeq === undefined || untilSeq === undefined ? undefined : { afterSeq, untilSeq };

interface SyncedTable {
  id: Column;
  seq: Column;
  deletedAt: Column;
}

/**
 * A range fetch keeps deleted rows for caches to drop, and orders by `seq` and `id`.
 * A capped page of a range fetch is then a whole prefix of the range.
 * AND each `where` term with the other filters: a bound inside an OR group bounds nothing.
 */
export function seqRangeFetch(table: SyncedTable, range: SeqRange | undefined): { where: SQL[]; orderBy?: SQL[] } {
  if (!range) return { where: [isNull(table.deletedAt)] };
  return { where: [gt(table.seq, range.afterSeq), lte(table.seq, range.untilSeq)], orderBy: [asc(table.seq), asc(table.id)] };
}

/** A tombstone's fields besides `deletedAt`: what a client needs to drop the row; content and writers stay out. */
export const tombstoneKeys = (entityType: ProductEntityType) => [
  'id',
  'seq',
  'createdAt',
  'publishedAt',
  ...hierarchy.getOrderedAncestors(entityType).map((ancestor) => appConfig.entityIdColumnKeys[ancestor]),
];

/** Turns each soft-deleted row into its tombstone: a reader who never saw the row before its delete learns only that it is gone. */
export function projectTombstones<T extends { deletedAt: string | null }>(entityType: ProductEntityType, rows: T[]) {
  const kept = new Set(tombstoneKeys(entityType));
  return rows.map((row) =>
    row.deletedAt === null ? row : { ...Object.fromEntries(Object.entries(row).filter(([key]) => kept.has(key))), deletedAt: row.deletedAt },
  );
}
