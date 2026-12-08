import { hashKey, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { ApiError } from '~/lib/api';
import { getQueryItems, isInfiniteQueryData } from '~/query/basic/mutate-query';
import type { PageParam, QueryData } from '~/query/types';

/** Sets no `staleTime`: lists inherit the global default from `query-client.ts`. */
const baseInfiniteQueryOptions = {
  initialPageParam: '',
  getNextPageParam: (lastPage: QueryData<unknown>): PageParam | undefined => lastPage.nextPageToken,
};

export const pageQuery = (maxPageSize: number, pageToken: PageParam) => (pageToken ? { maxPageSize, pageToken } : { maxPageSize });

/** A list starts over at most once a minute: a failing token from a fresh first page is a server fault and toasts. */
const restartInterval = 60_000;

const restartedAt = new Map<string, number>();

/** Errors that started their list over, which the global handler shows no toast for. */
const restartErrors = new WeakSet<Error>();

/** Resets the list to its first page once the failed read has settled into the query's state. */
const startOver = (client: QueryClient, queryKey: QueryKey, error: ApiError) => {
  const hash = hashKey(queryKey);
  if (Date.now() - (restartedAt.get(hash) ?? 0) < restartInterval) return;
  restartedAt.set(hash, Date.now());
  restartErrors.add(error);
  setTimeout(() => client.resetQueries({ queryKey, exact: true }));
};

type TokenPageContext = { pageParam: PageParam; signal: AbortSignal; client: QueryClient; queryKey: QueryKey };

/**
 * A page token the server refuses after a params change or key rotation starts the list over without a toast.
 * A call site with a `meta` of its own spreads this `meta` into it.
 */
export const tokenPaging = <TPage extends QueryData<unknown>>(fetchPage: (pageToken: PageParam, signal: AbortSignal) => Promise<TPage>) => ({
  queryFn: async ({ pageParam, signal, client, queryKey }: TokenPageContext) => {
    try {
      return await fetchPage(pageParam, signal);
    } catch (error) {
      if (pageParam && error instanceof ApiError && error.type === 'invalid_page_token') startOver(client, queryKey, error);
      throw error;
    }
  },
  meta: { suppressGlobalErrorToast: (error: ApiError) => restartErrors.has(error) },
  ...baseInfiniteQueryOptions,
});

type Live<T> = Exclude<T, { deletedAt: string }>;

/** For a page outside a range read, which holds no tombstones: the filter only narrows the row type. */
export const liveItems = <T extends { deletedAt: string | null }>({ results, ...page }: QueryData<T>): QueryData<Live<T>> => ({
  ...page,
  results: results.filter((item): item is Live<T> => item.deletedAt === null),
});

/** Parts whose absence on a row means the list was fetched without asking for them. */
const listIncludes = ['counts', 'members'] as const;

/** Refetches a fresh entry whose rows lack a wanted part: lists with fewer `include` parts share the cache entry. */
export function refetchOnMountForIncluded(include: string | undefined) {
  const wanted = listIncludes.filter((part) => include?.split(',').includes(part));
  if (!wanted.length) return true;
  return ({ state }: { state: { data?: unknown } }): boolean | 'always' => {
    const firstRow = isInfiniteQueryData<{ included?: Record<string, unknown>; counts?: unknown }>(state.data)
      ? getQueryItems(state.data)[0]
      : undefined;
    return firstRow && wanted.some((part) => firstRow.included?.[part] === undefined && (part !== 'counts' || firstRow.counts === undefined))
      ? 'always'
      : true;
  };
}
