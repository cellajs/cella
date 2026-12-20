// review:unreviewed

import type { EntityType } from 'shared';
import { createEntityKeys } from '~/query/lists/create-query-keys';
import { listRows } from '~/query/lists/list-data';
import { queryClient } from '~/query/query-client';

type Matcher<T> = string | ((item: T) => boolean);

/** Also returns the holding query's `dataUpdatedAt`, to prime a detail query as old as its source. */
export function findCachedEntry<T extends { id: string }>(
  entityType: EntityType,
  matcher: Matcher<T>,
): { item: T; dataUpdatedAt: number } | undefined {
  const keys = createEntityKeys(entityType);

  if (typeof matcher === 'string') {
    const detail = queryClient.getQueryState<T>(keys.detail.byId(matcher));
    if (detail?.data) return { item: detail.data, dataUpdatedAt: detail.dataUpdatedAt };
  }

  const matches = typeof matcher === 'string' ? (item: T) => item.id === matcher : matcher;

  for (const query of queryClient.getQueryCache().findAll({ queryKey: keys.list.base })) {
    const found = listRows<T>(query.state.data).find(matches);
    if (found) return { item: found, dataUpdatedAt: query.state.dataUpdatedAt };
  }

  // A row no list holds, such as a channel opened by its id, sits in its detail alone
  for (const { queryKey } of queryClient.getQueryCache().findAll({ queryKey: keys.detail.base })) {
    const detail = queryClient.getQueryState<T>(queryKey);
    if (detail?.data && matches(detail.data)) return { item: detail.data, dataUpdatedAt: detail.dataUpdatedAt };
  }

  return undefined;
}

export function findInCache<T extends { id: string }>(entityType: EntityType, matcher: Matcher<T>): T | undefined {
  return findCachedEntry(entityType, matcher)?.item;
}

/** Primes a detail query as old as the query holding the row: primed data without its age counts as fresh when it mounts. */
export function primedDetail<T extends { id: string }>(entityType: EntityType, id: string) {
  return {
    initialData: () => findCachedEntry<T>(entityType, id)?.item,
    initialDataUpdatedAt: () => findCachedEntry<T>(entityType, id)?.dataUpdatedAt,
  };
}
