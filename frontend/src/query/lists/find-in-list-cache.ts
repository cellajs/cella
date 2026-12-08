import type { EntityType } from 'shared';
import { createEntityKeys } from '~/query/lists/create-query-keys';
import { flattenInfiniteData } from '~/query/lists/list-data';
import { queryClient } from '~/query/query-client';

type Matcher<T> = string | ((item: T) => boolean);

/** A cached row with the `dataUpdatedAt` of the query that holds it, to seed a detail query as old as its source. */
export function findCachedEntry<T extends { id: string }>(entityType: EntityType, matcher: Matcher<T>): { item: T; updatedAt: number } | undefined {
  const keys = createEntityKeys(entityType);

  if (typeof matcher === 'string') {
    const detail = queryClient.getQueryState<T>(keys.detail.byId(matcher));
    if (detail?.data) return { item: detail.data, updatedAt: detail.dataUpdatedAt };
  }

  const matches = typeof matcher === 'string' ? (item: T) => item.id === matcher : matcher;

  for (const query of queryClient.getQueryCache().findAll({ queryKey: keys.list.base })) {
    const found = flattenInfiniteData<T>(query.state.data).find(matches);
    if (found) return { item: found, updatedAt: query.state.dataUpdatedAt };
  }

  return undefined;
}

/** Checks the detail cache first, then list caches. The matcher is an id or a function that tells a match. */
export function findInCache<T extends { id: string }>(entityType: EntityType, matcher: Matcher<T>): T | undefined {
  return findCachedEntry(entityType, matcher)?.item;
}

/**
 * Seeds a detail query from the cache, as old as the query that holds the row: a seed without its age counts as fresh
 * from the moment it mounts. Spread it into the detail's options.
 */
export function detailSeed<T extends { id: string }>(entityType: EntityType, id: string) {
  return {
    initialData: () => findCachedEntry<T>(entityType, id)?.item,
    initialDataUpdatedAt: () => findCachedEntry<T>(entityType, id)?.updatedAt,
  };
}
