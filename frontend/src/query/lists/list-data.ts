// review:unreviewed

import type { QueryKey } from '@tanstack/react-query';
import { isRecord } from 'shared/utils/as-record';
import type { RowBase } from '~/query/lists/types';
import { queryClient } from '~/query/query-client';
import type { ListData, ListPage, PagedList } from '~/query/types';

export const isListPage = (data: unknown): data is ListPage<unknown> =>
  isRecord(data) && Array.isArray(data.results) && typeof data.totalSize === 'number';

/** Each page is checked as `isListPage` checks it; a page param is taken as the query wrote it. */
export const isPagedList = (data: unknown): data is PagedList<unknown> =>
  isRecord(data) && Array.isArray(data.pages) && data.pages.every(isListPage) && Array.isArray(data.pageParams);

/** A cached detail: a record with a string `id`. */
export const isRow = (data: unknown): data is RowBase => isRecord(data) && typeof data.id === 'string';

/**
 * A row a later page repeats shows once, on the earlier page: a row entering ahead of a page shifts later pages.
 * Given `unknown` data, the caller vouches for `TItem`: the guards check the container, never its rows.
 */
export function listRows<TItem>(data: ListPage<TItem> | { pages: ListPage<TItem>[] }): TItem[];
export function listRows<TItem>(data: unknown): TItem[];
export function listRows(data: unknown): unknown[] {
  if (isListPage(data)) return data.results;
  // Pages count without their params: the typed overload takes `{ pages }` alone
  if (!isRecord(data) || !Array.isArray(data.pages)) return [];
  const seen = new Set<unknown>();
  return data.pages
    .flatMap((page: unknown) => (isRecord(page) && Array.isArray(page.results) ? page.results : []))
    .filter((row) => {
      const id = isRecord(row) ? row.id : undefined;
      if (id === undefined) return true;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
}

/** The caller vouches for `TItem`, as with TanStack's `getQueriesData<T>`: the guards check the container alone. */
export function forEachListQuery<TItem = RowBase>(prefix: QueryKey, visit: (queryKey: QueryKey, data: ListData<TItem>) => void): void {
  for (const [queryKey, data] of queryClient.getQueriesData<ListData<TItem>>({ queryKey: prefix })) {
    if (isListPage(data) || isPagedList(data)) visit(queryKey, data);
  }
}

/** Keeps the page object when `mapItems` returns the same array, and the data object when no page changed. */
export function mapListRows<TItem>(data: ListData<TItem>, mapItems: (items: TItem[], pageIndex: number) => TItem[], totalDelta = 0): ListData<TItem> {
  if (isListPage(data)) {
    const results = mapItems(data.results, 0);
    return results === data.results && !totalDelta ? data : { ...data, results, totalSize: data.totalSize + totalDelta };
  }

  let changed = false;
  const pages = data.pages.map((page, index) => {
    const results = mapItems(page.results, index);
    if (results === page.results && !totalDelta) return page;
    changed = true;
    return { ...page, results, totalSize: page.totalSize + totalDelta };
  });
  return changed ? { ...data, pages } : data;
}
