// review:unreviewed

import type { PageSlice } from '#/utils/list-page';

/**
 * A list's `total`: the page length, an eventually consistent `counter` or an `exact` `COUNT(*)`.
 * `getTotal` builds a fresh query: drizzle builders mutate, and a shared one carries the page's limit and offset.
 */
export type ListTotalSource = { kind: 'pageLength' } | { kind: 'counter' | 'exact'; getTotal: () => Promise<number> };

/** A slice's rows, and the total of the whole list. */
export interface SliceRows<T> {
  items: T[];
  total: number;
}

/** An `exact` source from a `count()` query. */
export const exactTotal = (countQuery: PromiseLike<{ total: number }[]>): ListTotalSource => ({
  kind: 'exact',
  getTotal: async () => (await countQuery)[0].total,
});

/**
 * Runs the items query and a `counter` total in parallel; an `exact` count waits for the page and runs only when the page
 * leaves the total open.
 * @param page - The slice `itemsQuery` reads.
 */
export async function resolveListTotal<TItem>(itemsQuery: PromiseLike<TItem[]>, source: ListTotalSource, page: PageSlice): Promise<SliceRows<TItem>> {
  if (source.kind === 'pageLength') {
    const items = await itemsQuery;
    return { items, total: items.length };
  }

  if (source.kind === 'exact') {
    const items = await itemsQuery;
    // A page shorter than its limit is the last: its statement passed every row the offset skipped, unless it is empty past the first.
    const endsList = items.length < page.limit && (items.length > 0 || page.offset === 0);
    return { items, total: endsList ? page.offset + items.length : await source.getTotal() };
  }

  const [items, total] = await Promise.all([itemsQuery, source.getTotal()]);
  return { items, total };
}
