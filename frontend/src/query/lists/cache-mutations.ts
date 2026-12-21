// review:unreviewed

import type { QueryFilters, QueryKey, SetDataOptions } from '@tanstack/react-query';
import { unhandled } from 'shared/utils/unhandled';
import { isFilterSegment } from '~/query/lists/create-query-keys';
import { forEachListQuery, isPagedList, listRows, mapListRows } from '~/query/lists/list-data';
import type { RowBase } from '~/query/lists/types';
import { queryClient } from '~/query/query-client';
import type { ListData } from '~/query/types';

type QueryDataAction = 'create' | 'update' | 'remove';

/** `setQueryData` wrapper that preserves existing `isInvalidated` state; returning the same reference or undefined is a no-op. */
export function writeKeepingInvalidated<T>(queryKey: QueryKey, update: (data: T | undefined) => T | undefined, options?: SetDataOptions): void {
  const query = queryClient.getQueryCache().get(queryClient.defaultQueryOptions({ queryKey }).queryHash);
  const wasInvalidated = query?.state.isInvalidated ?? false;
  const written = queryClient.setQueryData<T>(
    queryKey,
    (data) => {
      const next = update(data);
      return next === data ? undefined : next;
    },
    options,
  );
  if (written !== undefined && wasInvalidated) query?.invalidate();
}

/** Cancels in-flight fetches for populated queries under `queryKey` and re-invalidates those that were invalidated or fetching. */
export async function cancelKeepingInvalidated(queryKey: QueryKey): Promise<void> {
  const filters: QueryFilters = { queryKey, predicate: ({ state }) => state.data !== undefined };
  const owed = queryClient
    .getQueryCache()
    .findAll(filters)
    .filter(({ state }) => state.isInvalidated || state.fetchStatus !== 'idle');
  await queryClient.cancelQueries(filters);
  for (const query of owed) query.invalidate();
}

function getQueryKeySortOrder(queryKey: QueryKey): 'asc' | 'desc' {
  const orderBy = queryKey.filter(isFilterSegment).find((segment) => 'orderBy' in segment)?.orderBy;
  return orderBy === 'createdAt' || orderBy === 'createdAt asc' ? 'asc' : 'desc';
}

function changePageItems<T extends RowBase>(pageItems: T[], changedItems: T[], action: QueryDataAction, insertOrder?: 'asc' | 'desc') {
  switch (action) {
    case 'create':
      return insertOrder === 'asc' ? [...pageItems, ...changedItems] : [...changedItems, ...pageItems];
    case 'update': {
      const updates = new Map(changedItems.map((item) => [item.id, item]));
      return pageItems.map((item) => updates.get(item.id) ?? item);
    }
    case 'remove': {
      const removedIds = new Set(changedItems.map(({ id }) => id));
      return pageItems.filter((item) => !removedIds.has(item.id));
    }
    default:
      return unhandled(action);
  }
}

// Adjust totals only by rows actually added or removed to prevent drift on partial overlap.
function changeListItems(data: ListData<RowBase>, items: RowBase[], action: QueryDataAction, insertOrder?: 'asc' | 'desc') {
  const cachedIds = new Set(listRows(data).map(({ id }) => id));
  const changedItems = items.filter(({ id }) => (action === 'create' ? !cachedIds.has(id) : cachedIds.has(id)));
  if (!changedItems.length) return data;

  if (action === 'create') {
    const insertPage = insertOrder === 'asc' && isPagedList(data) ? data.pages.length - 1 : 0;
    return mapListRows(
      data,
      (pageItems, index) => (index === insertPage ? changePageItems(pageItems, changedItems, action, insertOrder) : pageItems),
      changedItems.length,
    );
  }

  const changedIds = new Set(changedItems.map(({ id }) => id));
  return mapListRows(
    data,
    (pageItems) => (pageItems.some(({ id }) => changedIds.has(id)) ? changePageItems(pageItems, changedItems, action) : pageItems),
    action === 'remove' ? -changedItems.length : 0,
  );
}

// Paged lists insert new rows by the key's `createdAt` order; flat lists prepend them.
function changeListData(queryKey: QueryKey, items: RowBase[], action: QueryDataAction): void {
  writeKeepingInvalidated<ListData<RowBase>>(
    queryKey,
    (data) => data && changeListItems(data, items, action, isPagedList(data) ? getQueryKeySortOrder(queryKey) : undefined),
  );
}

export interface ListChanges {
  remove: RowBase[];
  update: RowBase[];
  create: RowBase[];
}

/** Applies removals, updates, and inserts in one write (requires distinct row ids). */
export function writeListChanges(queryKey: QueryKey, { remove, update, create }: ListChanges): void {
  writeKeepingInvalidated<ListData<RowBase>>(queryKey, (data) => {
    if (!data) return data;
    const insertOrder = isPagedList(data) ? getQueryKeySortOrder(queryKey) : undefined;
    const kept = changeListItems(changeListItems(data, remove, 'remove'), update, 'update');
    return changeListItems(kept, insertOrder === 'asc' ? create : create.toReversed(), 'create', insertOrder);
  });
}

function changeMatchingLists(queryKey: QueryKey, items: RowBase[], action: QueryDataAction) {
  forEachListQuery(queryKey, (key) => changeListData(key, items, action));
}

export function cacheCreate(queryKey: QueryKey, items: RowBase[]) {
  changeMatchingLists(queryKey, items, 'create');
}

export function cacheUpdate(queryKey: QueryKey, items: RowBase[]) {
  changeMatchingLists(queryKey, items, 'update');
}

export function cacheRemove(queryKey: QueryKey, items: RowBase[]) {
  changeMatchingLists(queryKey, items, 'remove');
}

/** Matches the detail keys of `ids` and every key below them. */
function detailsById(detailBase: QueryKey, ids: Iterable<string>): QueryFilters | null {
  const idSet = new Set<unknown>(ids);
  if (idSet.size === 0) return null;
  const idIndex = detailBase.length;
  return { queryKey: detailBase, predicate: ({ queryKey }) => idSet.has(queryKey[idIndex]) };
}

export function removeDetailQueriesById(detailBase: QueryKey, ids: Iterable<string>) {
  const filters = detailsById(detailBase, ids);
  if (filters) queryClient.removeQueries(filters);
}

/** Removes detail queries once they have zero observers (prevents immediate refetch of mounted details). */
export function removeDetailQueriesOnceUnobserved(detailBase: QueryKey, ids: Iterable<string>) {
  const filters = detailsById(detailBase, ids);
  if (!filters) return;

  const cache = queryClient.getQueryCache();
  for (const query of cache.findAll(filters)) {
    if (query.getObserversCount() === 0) {
      cache.remove(query);
      continue;
    }
    const unsubscribe = cache.subscribe((event) => {
      if (event.query !== query) return;
      // Removed by other code: nothing is left to wait for.
      if (event.type === 'removed') return unsubscribe();
      if (event.type !== 'observerRemoved' || query.getObserversCount() > 0) return;
      unsubscribe();
      cache.remove(query);
    });
  }
}
