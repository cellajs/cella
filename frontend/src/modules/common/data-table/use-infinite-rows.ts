import { type InfiniteData, keepPreviousData, type QueryKey, type UseInfiniteQueryOptions, useInfiniteQuery } from '@tanstack/react-query';
import { listRows } from '~/query/lists/list-data';
import type { ListPage } from '~/query/types';

/** Flattens a paged list query into table rows; a search, filter or sort keeps the previous rows until its own arrive. */
export function useInfiniteRows<TRow, TError, TQueryKey extends QueryKey, TPageParam>(
  options: UseInfiniteQueryOptions<ListPage<TRow>, TError, InfiniteData<ListPage<TRow>>, TQueryKey, TPageParam>,
) {
  const query = useInfiniteQuery({ placeholderData: keepPreviousData, ...options, select: (data) => listRows(data) });
  const { data: rows, isLoading, isFetching, error, fetchNextPage, hasNextPage } = query;

  return { rows, isLoading, isFetching, error, hasNextPage, fetchMore: fetchNextPage };
}
