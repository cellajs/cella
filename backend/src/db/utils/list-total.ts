// review:unreviewed

import { count, type Subquery } from 'drizzle-orm';
import type { DbOrTx } from '#/db/db';
import type { PageSlice } from '#/utils/list-page';

/** The most rows a list counts: a longer list reports a lower total with `totalCapped`. */
export const totalCap = 10_000;

/** A list's `total`: the page length, or a count that stops one row past `totalCap`. */
export type ListTotalSource = { kind: 'pageLength' } | { kind: 'counted'; getTotal: () => Promise<number> };

/** A slice's rows, and the total of the whole list. */
export interface SliceRows<T> {
  items: T[];
  total: number;
  /** The count stopped: the list holds `total` rows or more. */
  totalCapped?: true;
}

/** A query of the list's rows that selects one column, built for the count alone: `limit` changes it. */
interface RowsQuery {
  limit: (limit: number) => { as: (alias: string) => Subquery };
}

/** A `counted` source: the count reads at most one row past `totalCap` of `rows`. */
export const cappedTotal = (db: DbOrTx, rows: RowsQuery): ListTotalSource => ({
  kind: 'counted',
  getTotal: async () => (await db.select({ total: count() }).from(rows.limit(totalCap + 1).as('counted')))[0].total,
});

/**
 * The page's rows and the list's total. The count runs only after a full page that ends at or below `totalCap`.
 * A shorter page is the last and gives the exact total; a full page past the cap reports the rows read so far with `totalCapped`.
 * @param page - The slice `itemsQuery` reads.
 */
export async function resolveListTotal<TItem>(itemsQuery: PromiseLike<TItem[]>, source: ListTotalSource, page: PageSlice): Promise<SliceRows<TItem>> {
  const items = await itemsQuery;
  if (source.kind === 'pageLength') return { items, total: items.length };

  const read = page.offset + items.length;
  // An empty page past the first tells nothing about the rows before it: it is counted
  if (items.length > 0 || page.offset === 0) {
    // A page shorter than its limit is the last: its statement passed every row the offset skipped
    if (items.length < page.limit) return { items, total: read };
    if (read > totalCap) return { items, total: read, totalCapped: true };
  }

  const counted = await source.getTotal();
  return counted > totalCap ? { items, total: totalCap, totalCapped: true } : { items, total: counted };
}
