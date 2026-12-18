// review:unreviewed

import { onlineManager, type QueryClient, type QueryKey, type QueryMeta, type SkipToken } from '@tanstack/react-query';
import type { ProductEntityType } from 'shared';
import { productTypeOf } from '~/query/lists/create-query-keys';
import { isListPage, isPagedList, listRows } from '~/query/lists/list-data';
import { syncStaleTime } from '~/query/lists/sync-stale-state';
import type { RowBase } from '~/query/lists/types';
import type { ListPage, PagedList, PageParam } from '~/query/types';
import { rowIdsOfMutations, succeededSince } from '~/query/writes/mutation-queue';
import { createRowsOf, deletedIdsOf } from '~/query/writes/mutation-variables';

/** Only a canonical list passes its home: sync puts its new rows in it, and it never goes stale by time. */
interface ListHome {
  organizationId: string;
  tenantId: string;
}

/** Any other list names how long its rows stay fresh: `syncStaleTime`, or milliseconds of its own where its rows bring no change frame. */
interface ListStaleTime {
  staleTime: number | (() => number);
}

/** Query context of a synced list's read; its `signal` never aborts. */
interface ListReadContext<TKey> {
  client: QueryClient;
  queryKey: TKey;
  meta: QueryMeta | undefined;
  signal: AbortSignal;
}

interface PageReadContext<TKey> extends ListReadContext<TKey> {
  pageParam: PageParam;
  direction: 'forward' | 'backward';
}

type List = ListPage<RowBase>;
type Read<TContext> = (context: TContext) => List | Promise<List>;

interface ListOptions<T extends { queryKey: QueryKey }> {
  queryKey: QueryKey;
  queryFn?: SkipToken | Read<ListReadContext<T['queryKey']>>;
}
interface PagedListOptions<T extends { queryKey: QueryKey }> {
  queryKey: QueryKey;
  getNextPageParam: unknown;
  queryFn?: SkipToken | Read<PageReadContext<T['queryKey']>>;
}
type AnyListOptions = ListOptions<{ queryKey: QueryKey }> | PagedListOptions<{ queryKey: QueryKey }>;

/** Query-core cancels a read that took the query's own signal once its last observer leaves, discarding the read. */
const neverAborted = new AbortController().signal;

/** The rows of the entity type's mutations that a list fetch must not undo. */
interface PendingRows {
  ids: Set<string>;
  deleted: Set<string>;
  created: Set<string>;
}

const createdIdsOf = (variables: unknown): string[] => createRowsOf(variables).flatMap(({ id }) => (typeof id === 'string' ? [id] : []));

/** The rows of pending mutations, and with `readStartedAt` (epoch ms) of those that started and succeeded since. */
function pendingRows(client: QueryClient, entityType: ProductEntityType, readStartedAt = Number.POSITIVE_INFINITY): PendingRows {
  const rowIds = (idsOf?: (variables: unknown) => string[]) =>
    rowIdsOfMutations(
      client,
      entityType,
      { predicate: (mutation) => mutation.state.status === 'pending' || succeededSince(mutation, readStartedAt) },
      idsOf,
    );
  return { ids: rowIds(), deleted: rowIds(deletedIdsOf), created: rowIds(createdIdsOf) };
}

const union = (a: PendingRows, b: PendingRows): PendingRows => ({
  ids: new Set([...a.ids, ...b.ids]),
  deleted: new Set([...a.deleted, ...b.deleted]),
  created: new Set([...a.created, ...b.created]),
});

/** Adds each row of `ids` the cached page holds and `results` lacks, after the row it follows in the cached page. */
function withCachedRows(results: RowBase[], cachedPage: RowBase[], ids: Set<string>): RowBase[] {
  const resultIds = new Set(results.map(({ id }) => id));
  const following = new Map<string | undefined, RowBase[]>();
  let previous: string | undefined;
  for (const row of cachedPage) {
    if (resultIds.has(row.id)) previous = row.id;
    else if (ids.has(row.id)) following.set(previous, [...(following.get(previous) ?? []), row]);
  }
  return [...(following.get(undefined) ?? []), ...results.flatMap((row) => [row, ...(following.get(row.id) ?? [])])];
}

/** A later page of a refetch has no copy: a sealed token never repeats. */
const cachedCopyOf = (cached: PagedList<unknown>, pageParam: PageParam): RowBase[] =>
  listRows<RowBase>(cached.pages.find((_, index) => cached.pageParams[index] === pageParam));

/**
 * A row a mutation held during the read shows as the cache holds it, or not at all when a delete removed it.
 * A page takes back only a create's rows its cached copy holds; other created rows show once their create settles.
 */
function keepPendingRows(client: QueryClient, queryKey: QueryKey, read: List, atStart: PendingRows, atEnd: PendingRows, pageParam?: PageParam): List {
  const cached = client.getQueryData(queryKey);
  const pending = union(atStart, atEnd);
  if ((!isListPage(cached) && !isPagedList(cached)) || !pending.ids.size) return read;

  const cachedRows = new Map(
    listRows<RowBase>(cached)
      .filter(({ id }) => pending.ids.has(id))
      .map((row) => [row.id, row]),
  );
  const hidden = new Set(read.results.filter(({ id }) => pending.deleted.has(id) && !cachedRows.has(id)).map(({ id }) => id));
  const results = read.results.flatMap((row) => (hidden.has(row.id) ? [] : [cachedRows.get(row.id) ?? row]));
  if (pageParam !== undefined) {
    const page = withCachedRows(results, isPagedList(cached) ? cachedCopyOf(cached, pageParam) : [], pending.created);
    return { ...read, results: page, totalSize: read.totalSize + page.length - read.results.length };
  }

  const readIds = new Set(read.results.map(({ id }) => id));
  const takenBack = [...cachedRows.values()].filter(({ id }) => !readIds.has(id));
  return { ...read, results: [...takenBack, ...results], totalSize: read.totalSize + takenBack.length - hidden.size };
}

/**
 * An invalidated list refetches on mount even when the global `refetchOnMount` is false.
 * Offline it shows as it is, with no failed read: it refetches on reconnect.
 */
const refetchOnMount = (): boolean => onlineManager.isOnline();

/** A canonical list passes its home and stays fresh with sync; any other list, a paged one included, passes its `staleTime`. */
export function syncedListOptions<T extends ListOptions<T>>(options: T, freshness: ListHome | ListStaleTime): T;
export function syncedListOptions<T extends PagedListOptions<T>>(options: T, freshness: ListStaleTime): T;
export function syncedListOptions(options: AnyListOptions, freshness: ListHome | ListStaleTime): AnyListOptions {
  const { queryKey } = options;
  const synced = { ...options, staleTime: 'staleTime' in freshness ? freshness.staleTime : syncStaleTime };
  // A key that names no product has no cursor or queued writes for the sync rules to read.
  const entityType = productTypeOf(queryKey);
  if (!entityType) return synced;

  if ('getNextPageParam' in options) {
    const { queryFn: readPage } = options;
    if (typeof readPage !== 'function') return synced;
    return Object.assign(synced, {
      refetchOnMount,
      queryFn: async ({ client, meta, pageParam, direction }: Omit<PageReadContext<QueryKey>, 'queryKey' | 'signal'>) => {
        const startedAt = Date.now();
        const pendingAtStart = pendingRows(client, entityType);
        const page = await readPage({ client, queryKey, meta, pageParam, direction, signal: neverAborted });
        return keepPendingRows(client, queryKey, page, pendingAtStart, pendingRows(client, entityType, startedAt), pageParam);
      },
    });
  }

  const { queryFn: readList } = options;
  if (typeof readList !== 'function') return synced;
  return Object.assign(synced, {
    refetchOnMount,
    queryFn: async ({ client, meta }: Omit<ListReadContext<QueryKey>, 'queryKey' | 'signal'>) => {
      const startedAt = Date.now();
      const pendingAtStart = pendingRows(client, entityType);
      const list = await readList({ client, queryKey, meta, signal: neverAborted });
      return keepPendingRows(client, queryKey, list, pendingAtStart, pendingRows(client, entityType, startedAt));
    },
  });
}
