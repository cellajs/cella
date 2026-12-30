// review:unreviewed

import { count, type Subquery } from 'drizzle-orm';
import type { DbOrTx } from '#/db/db';
import type { PageSlice } from '#/utils/list-page';
import type { SeqRange } from '#/utils/seq-range';

/** The most rows a list counts: a longer list reports where its count stopped (`ListTotal`). */
export const totalCap = 10_000;

/** Where a list's total comes from: the organization's `counter` (it trails CDC), or a count that stops one row past `totalCap`. */
export interface ListTotalSource {
  kind: 'counter' | 'counted';
  getTotal: () => Promise<number>;
}

/** A list's total: a number is exact, and `atLeast` is where the count stopped. An operation passes it on as it got it. */
export type ListTotal = number | { atLeast: number };

/** A slice's rows, and the total of the whole list. */
export interface SliceRows<T> {
  items: T[];
  total: ListTotal;
}

/** A query of the list's rows that selects one column, built for the count alone: `limit` changes it. */
export interface RowsQuery {
  limit: (limit: number) => { as: (alias: string) => Subquery };
}

/** A `counted` source: the count reads at most one row past `totalCap` of `rows`. */
export const cappedTotal = (db: DbOrTx, rows: RowsQuery): ListTotalSource => ({
  kind: 'counted',
  getTotal: async () => (await db.select({ total: count() }).from(rows.limit(totalCap + 1).as('counted')))[0].total,
});

/**
 * The page's rows and the list's total. A page shorter than its limit is the last and gives the exact total without a read of the source.
 * A count runs only after a full page that ends at or below `totalCap`: a full page past the cap reports the rows read so far as `atLeast`.
 * @param page - The slice `itemsQuery` reads. With a `range` it is a sync chunk, whose total is its own length.
 */
export async function resolveListTotal<TItem>(
  itemsQuery: PromiseLike<TItem[]>,
  source: ListTotalSource,
  page: PageSlice & { range?: SeqRange },
): Promise<SliceRows<TItem>> {
  const items = await itemsQuery;
  if (page.range) return { items, total: items.length };

  // An empty page past the first tells nothing about the rows before it: the source alone gives its total
  const reachesRows = items.length > 0 || page.offset === 0;
  const read = reachesRows ? page.offset + items.length : 0;
  // A page shorter than its limit is the last: its statement passed every row the offset skipped
  if (reachesRows && items.length < page.limit) return { items, total: read };
  // A counter that trails a create is below the rows a full page proves
  if (source.kind === 'counter') return { items, total: Math.max(await source.getTotal(), read) };
  if (read > totalCap) return { items, total: { atLeast: read } };

  const counted = await source.getTotal();
  return { items, total: counted > totalCap ? { atLeast: totalCap } : counted };
}
