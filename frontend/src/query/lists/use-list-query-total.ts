// review status:unreviewed

import { hashKey, type QueryKey } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { queryClient } from '~/query/query-client';
import type { ListData } from '~/query/types';

/** Null while the query fetches over initial data alone (`dataUpdatedAt` 0): no stale count shows. */
export function useListQueryTotal(queryKey: QueryKey) {
  const keyHash = hashKey(queryKey);

  return useSyncExternalStore(
    (onStoreChange) =>
      queryClient.getQueryCache().subscribe((event) => {
        if (event.query.queryHash === keyHash) onStoreChange();
      }),

    () => {
      const queryState = queryClient.getQueryState<ListData<unknown>>(queryKey);
      if (!queryState?.data) return null;

      if (queryState.dataUpdatedAt === 0 && queryState.fetchStatus === 'fetching') return null;

      if ('pages' in queryState.data) {
        const { pages } = queryState.data;
        return pages.length ? pages[pages.length - 1].totalSize : null;
      }
      return queryState.data.totalSize;
    },
  );
}
