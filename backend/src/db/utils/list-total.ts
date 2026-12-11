// review status:unreviewed

/**
 * A list's `total`: the page length, an eventually consistent `counter` or an `exact` `COUNT(*)`.
 * `getTotal` builds a fresh query: drizzle builders mutate, and a shared one carries the page's limit and offset.
 */
export type ListTotalSource = { kind: 'pageLength' } | { kind: 'counter' | 'exact'; getTotal: () => Promise<number> };

/** A window's rows, and the total of the whole list. */
export interface WindowRows<T> {
  items: T[];
  total: number;
}

/** An `exact` source from a `count()` query. */
export const exactTotal = (countQuery: PromiseLike<{ total: number }[]>): ListTotalSource => ({
  kind: 'exact',
  getTotal: async () => (await countQuery)[0].total,
});

/** Runs the items query and the total source in parallel. */
export async function resolveListTotal<TItem>(itemsQuery: PromiseLike<TItem[]>, source: ListTotalSource): Promise<WindowRows<TItem>> {
  if (source.kind === 'pageLength') {
    const items = await itemsQuery;
    return { items, total: items.length };
  }

  const [items, total] = await Promise.all([itemsQuery, source.getTotal()]);
  return { items, total };
}
