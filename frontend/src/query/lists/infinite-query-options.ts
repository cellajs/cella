import { hashKey, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { ApiError } from '~/lib/api';
import type { PageRequest } from '~/query/lists/fetch-all-pages';
import { isPagedList, listRows } from '~/query/lists/list-data';
import type { ListPage, PageParam } from '~/query/types';

/** Sets no `staleTime`: lists inherit the global default from `query-client.ts`. */
const baseInfiniteQueryOptions = {
  initialPageParam: '',
  getNextPageParam: (lastPage: ListPage<unknown>): PageParam | undefined => lastPage.nextPageToken,
};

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
 * Token paging over a list endpoint, `limit` rows a page: the queryFn reads the page the page param's token names, and the
 * first page sends no token. A token the server no longer opens (`invalid_page_token`: the list's params changed shape, or
 * the key that seals tokens rotated, as for a list restored from the persisted cache) starts the list over from its first
 * page, without the global toast. A call site that sets `meta` of its own spreads this `meta` into it.
 */
export const tokenPaging = <TPage extends ListPage<unknown>>(
  limit: number,
  fetchPage: (page: PageRequest, signal: AbortSignal) => Promise<TPage>,
) => ({
  queryFn: async ({ pageParam, signal, client, queryKey }: TokenPageContext) => {
    try {
      return await fetchPage(pageParam ? { maxPageSize: limit, pageToken: pageParam } : { maxPageSize: limit }, signal);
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
export const liveRows = <T extends { deletedAt: string | null }>({ results, ...page }: ListPage<T>): ListPage<Live<T>> => ({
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
    const firstRow = isPagedList<{ included?: Record<string, unknown>; counts?: unknown }>(state.data) ? listRows(state.data)[0] : undefined;
    return firstRow && wanted.some((part) => firstRow.included?.[part] === undefined && (part !== 'counts' || firstRow.counts === undefined))
      ? 'always'
      : true;
  };
}
