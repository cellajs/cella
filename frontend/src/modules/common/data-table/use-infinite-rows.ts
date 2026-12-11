// review status:unreviewed

import { type InfiniteData, keepPreviousData, type QueryKey, type UseInfiniteQueryOptions, useInfiniteQuery } from '@tanstack/react-query';
import { listRows } from '~/query/lists/list-data';
import type { ListPage } from '~/query/types';

/** A paged list's query state, which a table or grid shows and pages through; an absent flag is false. */
export interface ListPaging {
  isLoading?: boolean;
  isFetching?: boolean;
  error?: Error | null;
  hasNextPage: boolean;
  /** Absent for a list that holds every row. */
  fetchMore?: () => Promise<unknown>;
}

/** The rows of a paged list and its paging state, as `useInfiniteRows` returns them. */
export interface InfiniteRows<TRow> {
  rows: TRow[] | undefined;
  paging: Required<ListPaging>;
}

export function useInfiniteRows<TRow, TError extends Error, TQueryKey extends QueryKey, TPageParam>(
  options: UseInfiniteQueryOptions<ListPage<TRow>, TError, InfiniteData<ListPage<TRow>>, TQueryKey, TPageParam>,
): InfiniteRows<TRow> {
  const query = useInfiniteQuery({ placeholderData: keepPreviousData, ...options, select: (data) => listRows(data) });
  const { data: rows, isLoading, isFetching, error, fetchNextPage, hasNextPage } = query;

  return { rows, paging: { isLoading, isFetching, error, hasNextPage, fetchMore: fetchNextPage } };
}
