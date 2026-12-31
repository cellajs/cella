// review:unreviewed

import { type InfiniteData, keepPreviousData, type QueryKey, type UseInfiniteQueryOptions, useInfiniteQuery } from '@tanstack/react-query';
import { listRows } from '~/query/lists/list-data';
import { inPlaceErrorMeta } from '~/query/query-meta';
import type { ListPage } from '~/query/types';

/** A paged list's query state, which a table or grid shows and pages through; an absent flag is false. */
export interface ListPaging {
  isLoading?: boolean;
  isFetching?: boolean;
  /** The rows are the last search's until this one responds: an empty list shows no empty state meanwhile. */
  isNewSearch?: boolean;
  error?: Error | null;
  /** The error is of a repeated fetch: the rows are the last ones it got. */
  isRefreshError?: boolean;
  /** Repeats the fetch that failed: of the list, or of its next page. */
  retry?: () => Promise<unknown>;
  hasNextPage: boolean;
  /** Absent for a list that holds every row. */
  fetchMore?: () => Promise<unknown>;
}

/** The rows of a paged list and its paging state, as `useInfiniteRows` returns them. */
export interface InfiniteRows<TRow> {
  rows: TRow[] | undefined;
  paging: Required<ListPaging>;
}

/** The query takes no global toast: its table or grid shows a failed fetch in place of the rows. */
export function useInfiniteRows<TRow, TError extends Error, TQueryKey extends QueryKey, TPageParam>(
  options: UseInfiniteQueryOptions<ListPage<TRow>, TError, InfiniteData<ListPage<TRow>>, TQueryKey, TPageParam>,
): InfiniteRows<TRow> {
  const query = useInfiniteQuery({
    placeholderData: keepPreviousData,
    ...options,
    meta: inPlaceErrorMeta(options.meta),
    select: (data) => listRows(data),
  });
  const {
    data: rows,
    isLoading,
    isFetching,
    isPlaceholderData,
    isFetchNextPageError,
    isRefetchError,
    error,
    refetch,
    fetchNextPage,
    hasNextPage,
  } = query;

  const isNewSearch = isFetching && isPlaceholderData;
  const retry = () => (isFetchNextPageError ? fetchNextPage() : refetch());
  return {
    rows,
    paging: { isLoading, isFetching, isNewSearch, error, isRefreshError: isRefetchError, retry, hasNextPage, fetchMore: fetchNextPage },
  };
}
