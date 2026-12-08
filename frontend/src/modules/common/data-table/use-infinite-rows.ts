import { type InfiniteData, keepPreviousData, type QueryKey, type UseInfiniteQueryOptions, useInfiniteQuery } from '@tanstack/react-query';
import { getQueryItems } from '~/query/basic/mutate-query';
import type { QueryData } from '~/query/types';

export function useInfiniteRows<TRow, TError, TQueryKey extends QueryKey, TPageParam>(
  options: UseInfiniteQueryOptions<QueryData<TRow>, TError, InfiniteData<QueryData<TRow>>, TQueryKey, TPageParam>,
) {
  const query = useInfiniteQuery({ placeholderData: keepPreviousData, ...options, select: (data) => getQueryItems(data) });
  const { data: rows, isLoading, isFetching, error, fetchNextPage, hasNextPage } = query;

  return { rows, isLoading, isFetching, error, hasNextPage, fetchMore: fetchNextPage };
}
