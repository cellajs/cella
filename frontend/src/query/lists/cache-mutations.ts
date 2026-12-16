// review:unreviewed

import type { QueryFilters, QueryKey, SetDataOptions } from '@tanstack/react-query';
import { unhandled } from 'shared/utils/unhandled';
import { isFilterSegment } from '~/query/lists/create-query-keys';
import { forEachListQuery, isPagedList, listRows, mapListRows } from '~/query/lists/list-data';
import type { RowBase } from '~/query/lists/types';
import { queryClient } from '~/query/query-client';
import type { ListData } from '~/query/types';

type QueryDataAction = 'create' | 'update' | 'remove';

/**
 * `setQueryData` that leaves an invalidated query invalidated: a cache write is no read of the server.
 * @param update - Returning the same data or undefined writes nothing and keeps the timestamp.
 */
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

/**
 * A cancel restores the last write as fresh: each query that was invalidated or reading is invalidated again.
 * Spares a first read: nothing would start it again, and a list without data takes no optimistic row.
 */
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

/** Totals move only by rows that enter or leave: a partial overlap cannot drift them. */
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

/** A paged list takes new rows in the createdAt order its key names; a flat list prepends them. */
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

/** Rows need distinct ids; each goes where `changeListData` would put it alone, and the last prepended row leads. */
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

/**
 * Removes an observed detail once its page lets go: its observer would fetch it again at once.
 * An optimistic delete uses {@link removeDetailQueriesById}: its callbacks read a missing detail as deleted.
 */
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
