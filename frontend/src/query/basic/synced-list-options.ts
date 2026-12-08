import { type QueryClient, type QueryKey, type QueryMeta, replaceEqualDeep, type SkipToken } from '@tanstack/react-query';
import { hierarchy, type ProductEntityType } from 'shared';
import { isTombstone } from '~/query/basic/apply-entity-to-lists';
import { getEntityRangeFetch, rowOutsideRange, seqOf, syncChunkSize } from '~/query/basic/entity-query-registry';
import { getQueryItems, isInfiniteQueryData, isQueryData } from '~/query/basic/mutate-query';
import { syncStaleTime } from '~/query/basic/sync-stale-state';
import type { ItemData } from '~/query/basic/types';
import { productTypeOf } from '~/query/cache-migration';
import { isPending, rowIdsOfMutations, succeededSince } from '~/query/offline/mutation-queue';
import { createRowsOf, deletedIdsOf } from '~/query/offline/mutation-variables';
import { excludingRangeReads } from '~/query/realtime/fetch-prioritizer';
import { syncStore } from '~/query/realtime/sync-store';
import type { InfiniteQueryData, PageParam, QueryData } from '~/query/types';

/**
 * The organization of a canonical list, whose cursor its read is checked against. Only a home list, or the organization's
 * list that spans homes, passes one: a range row cannot be checked against a server filter.
 */
interface SyncedListScope {
  organizationId: string;
  tenantId: string;
}

/** The query's context as a synced list's read gets it; its `signal` never aborts. */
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

type List = QueryData<ItemData>;
type Read<TContext> = (context: TContext) => List | Promise<List>;

type ListOptions<T extends { queryKey: QueryKey }> = { queryKey: QueryKey; queryFn?: SkipToken | Read<ListReadContext<T['queryKey']>> };
type PagedListOptions<T extends { queryKey: QueryKey }> = {
  queryKey: QueryKey;
  getNextPageParam: unknown;
  queryFn?: SkipToken | Read<PageReadContext<T['queryKey']>>;
};
type AnyListOptions = ListOptions<{ queryKey: QueryKey }> | PagedListOptions<{ queryKey: QueryKey }>;

/** The read's signal: query-core cancels a read that took the query's own signal once its last screen leaves. */
const neverAborted = new AbortController().signal;

/** The newest read of each canonical list, by query hash: an older read's range loop stops once a newer one starts. */
const newestReads = new Map<string, object>();

/** A canonical read whose overlapped changes could not be read: it fails, so the cache keeps its patched list, marked, and no toast shows. */
class OverlappedChangesError extends Error {}

/** The rows of the entity type's mutations a list read must not undo, and of those the ones a delete removes and the ones a create adds. */
interface PendingRows {
  ids: Set<string>;
  deleted: Set<string>;
  created: Set<string>;
}

const createdIdsOf = (variables: unknown): string[] => createRowsOf(variables).flatMap(({ id }) => (typeof id === 'string' ? [id] : []));

/** The rows of the pending mutations, and at a read's end (`readStartedAt`, epoch ms) also of those that started and succeeded while it ran. */
function pendingRows(client: QueryClient, entityType: ProductEntityType, readStartedAt = Number.POSITIVE_INFINITY): PendingRows {
  const rowIds = (idsOf?: (variables: unknown) => string[]) =>
    rowIdsOfMutations(client, entityType, (mutation) => isPending(mutation) || succeededSince(mutation, readStartedAt), idsOf);
  return { ids: rowIds(), deleted: rowIds(deletedIdsOf), created: rowIds(createdIdsOf) };
}

const union = (a: PendingRows, b: PendingRows): PendingRows => ({
  ids: new Set([...a.ids, ...b.ids]),
  deleted: new Set([...a.deleted, ...b.deleted]),
  created: new Set([...a.created, ...b.created]),
});

/** A live range row belongs to a home list when it is homed there, and to a list that spans homes always. */
function fitsList(entityType: ProductEntityType, queryKey: QueryKey, row: ItemData): boolean {
  if (isTombstone(row)) return false;
  // A home key ends with its channel's id (`createEntityKeys`), a key that spans homes with its filters.
  const [, , , homeChannelId] = queryKey;
  return typeof homeChannelId !== 'string' || hierarchy.resolveDeepestAncestorId(entityType, row) === homeChannelId;
}

/** The read with a later range applied: a range row replaces its copy or enters where it fits, and leaves where it no longer does. */
function withRange(read: List, rows: ItemData[], fits: (row: ItemData) => boolean): List {
  if (!rows.length) return read;
  const ranged = new Map(rows.map((row) => [row.id, row]));
  const results = read.results.flatMap((item) => {
    const row = ranged.get(item.id);
    if (!row) return [item];
    return fits(row) ? [row] : [];
  });
  const readIds = new Set(read.results.map(({ id }) => id));
  const entered = rows.filter((row) => !readIds.has(row.id) && fits(row));
  return { ...read, results: [...entered, ...results], totalSize: read.totalSize + entered.length + results.length - read.results.length };
}

/**
 * The rows of the organization its cursor moved past since `afterSeq`, read a chunk at a time and again from the cursor
 * each time it moved meanwhile, until it stops or `isCurrent` says a newer read or a cancel replaced this one.
 * @throws {OverlappedChangesError} When a range read fails or answers rows outside its range.
 */
async function readOverlapped(
  entityType: ProductEntityType,
  scope: SyncedListScope,
  afterSeq: number,
  isCurrent: () => boolean,
): Promise<ItemData[]> {
  const rangeFetch = getEntityRangeFetch(entityType);
  const { organizationId, tenantId } = scope;
  const ranged = new Map<string, ItemData>();
  let fromSeq = afterSeq;
  let untilSeq = syncStore.getState().getOrgSeq(organizationId, entityType);

  while (rangeFetch && fromSeq < untilSeq && isCurrent()) {
    const query = { afterSeq: fromSeq, untilSeq, maxPageSize: syncChunkSize };
    const answer = await rangeFetch({ organizationId, tenantId, query }).catch((cause) => {
      throw new OverlappedChangesError('The changes a list read overlapped could not be read', { cause });
    });
    if (rowOutsideRange(answer.results, query)) throw new OverlappedChangesError('A range read answered rows outside its range');
    for (const row of answer.results) ranged.set(row.id, row);

    // A canonical read reads on past a full chunk of a list it holds whole: each row change has a position of its own, so it continues after its newest row.
    const full = answer.results.length >= syncChunkSize;
    const newest = Math.max(fromSeq, ...answer.results.flatMap((row) => seqOf(row) ?? []));
    if (full && newest === fromSeq) throw new OverlappedChangesError('A full range chunk carried no positions');
    fromSeq = full ? newest : untilSeq;
    // Changes may have arrived while the range was read.
    if (fromSeq >= untilSeq) untilSeq = syncStore.getState().getOrgSeq(organizationId, entityType);
  }
  return [...ranged.values()];
}

/** Marks a list for a refetch once query-core has cached `list`: a queryFn cannot mark its own result, whose success clears the mark. */
function markOnceCached(client: QueryClient, queryHash: string, list: List): void {
  // A cache listener runs within the success that caches the read; a microtask from the queryFn runs before it.
  const unsubscribe = client.getQueryCache().subscribe((event) => {
    if (event.query.queryHash !== queryHash) return;
    const settled = event.type === 'updated' && (event.action.type === 'error' || (event.action.type === 'success' && !event.action.manual));
    if (event.type !== 'removed' && !settled) return;
    unsubscribe();
    // A list that held data caches a structurally shared copy of the read.
    if (replaceEqualDeep(list, event.query.state.data) === list) event.query.invalidate();
  });
}

/**
 * Reads a canonical list and merges the changes the organization's cursor moved past while it ran, whose patches the
 * read's result overwrites. A read that started before the first cursor has no position to read on from: once a cursor
 * appeared during it, the list takes the read and a refetch mark.
 * @param finish - Turns the merged read into what the query caches, the list the mark waits for.
 * @throws {OverlappedChangesError} When the overlapped changes cannot be read and the list has data, which the failed read keeps.
 */
async function readAgainstDeltas(
  client: QueryClient,
  read: () => Promise<List>,
  finish: (list: List) => List,
  entityType: ProductEntityType,
  queryKey: QueryKey,
  scope: SyncedListScope,
): Promise<List> {
  const queryHash = client.defaultQueryOptions({ queryKey }).queryHash;
  const token = {};
  newestReads.set(queryHash, token);
  const isCurrent = () => newestReads.get(queryHash) === token && client.getQueryCache().get(queryHash)?.state.fetchStatus === 'fetching';

  try {
    const startCursor = syncStore.getState().getOrgSeq(scope.organizationId, entityType);
    const data = await read();
    if (syncStore.getState().getOrgSeq(scope.organizationId, entityType) <= startCursor) return finish(data);
    let unreadChanges = startCursor === 0;
    // The chase holds the organization's range reads: of those, only one already in flight moves the cursor on, and a second pass reads to it.
    const chase = () => readOverlapped(entityType, scope, startCursor, isCurrent);
    const rows = unreadChanges
      ? []
      : await excludingRangeReads(entityType, scope.organizationId, chase).catch((error) => {
          // A list with no data takes the read and a mark, the engine's answer to a range it cannot read.
          if (client.getQueryData(queryKey) !== undefined) throw error;
          unreadChanges = true;
          return [];
        });
    const list = finish(withRange(data, rows, (row) => fitsList(entityType, queryKey, row)));
    if (unreadChanges) markOnceCached(client, queryHash, list);
    return list;
  } finally {
    if (newestReads.get(queryHash) === token) newestReads.delete(queryHash);
  }
}

/**
 * The page with each row of `ids` its cached copy holds and it lacks, after the row it follows there, or first when no row
 * of the page precedes it there.
 */
function withCachedRows(results: ItemData[], cachedPage: ItemData[], ids: Set<string>): ItemData[] {
  const resultIds = new Set(results.map(({ id }) => id));
  const following = new Map<string | undefined, ItemData[]>();
  let previous: string | undefined;
  for (const row of cachedPage) {
    if (resultIds.has(row.id)) previous = row.id;
    else if (ids.has(row.id)) following.set(previous, [...(following.get(previous) ?? []), row]);
  }
  return [...(following.get(undefined) ?? []), ...results.flatMap((row) => [row, ...(following.get(row.id) ?? [])])];
}

/**
 * The cached copy of a page: the page read under `pageParam`. A refetch reads each later page under the token its fresh
 * previous page names, which a sealed token never repeats: such a page has no copy.
 */
const cachedCopyOf = (cached: InfiniteQueryData<ItemData>, pageParam: PageParam): ItemData[] =>
  cached.pages.find((_, index) => cached.pageParams[index] === pageParam)?.results ?? [];

/**
 * The read with each row a mutation held when the read started, holds as it ends or stored while it ran as the cache
 * holds it: the cached row, which a settle has replaced with the stored one, and none where a delete removed it. A row the
 * cache lacks for another mutation stays as read. A whole list also takes back every cached row of such a mutation that
 * the read lacks, such as an optimistic create. A page, read under `pageParam`, takes back only a create's rows, where its
 * cached copy holds them: a created row on a page without a copy shows again once its create settles. A pending update's
 * row it lacks shows on the page that holds it now. A list with no data takes the read.
 */
function keepPendingRows(client: QueryClient, queryKey: QueryKey, read: List, atStart: PendingRows, atEnd: PendingRows, pageParam?: PageParam): List {
  const cached = client.getQueryData(queryKey);
  const pending = union(atStart, atEnd);
  if ((!isQueryData<ItemData>(cached) && !isInfiniteQueryData<ItemData>(cached)) || !pending.ids.size) return read;

  const cachedRows = new Map(
    getQueryItems(cached)
      .filter(({ id }) => pending.ids.has(id))
      .map((row) => [row.id, row]),
  );
  const hidden = new Set(read.results.filter(({ id }) => pending.deleted.has(id) && !cachedRows.has(id)).map(({ id }) => id));
  const results = read.results.flatMap((row) => (hidden.has(row.id) ? [] : [cachedRows.get(row.id) ?? row]));
  if (pageParam !== undefined) {
    const page = withCachedRows(results, isInfiniteQueryData<ItemData>(cached) ? cachedCopyOf(cached, pageParam) : [], pending.created);
    return { ...read, results: page, totalSize: read.totalSize + page.length - read.results.length };
  }

  const readIds = new Set(read.results.map(({ id }) => id));
  const takenBack = [...cachedRows.values()].filter(({ id }) => !readIds.has(id));
  return { ...read, results: [...takenBack, ...results], totalSize: read.totalSize + takenBack.length - hidden.size };
}

/** A reader that mounts refetches a marked list whatever the global `refetchOnMount`: the mark says the list is incomplete, and `syncStaleTime` keeps a fresh one as it is. */
const refetchOnMount = true;

/**
 * A synced product list's options, as the module builds them, with the sync engine's read rules. A canonical list passes
 * its `scope`, and is fresh for as long as sync is (`syncStaleTime`) unless it names a `staleTime`. Any other list names
 * its own: sync keeps no list fresh whose rows bring no change frame, as those of a bound row.
 */
export function syncedListOptions<T extends ListOptions<T>>(options: T, scope?: SyncedListScope): T;
export function syncedListOptions<T extends PagedListOptions<T>>(options: T): T;
export function syncedListOptions(options: AnyListOptions, scope?: SyncedListScope): AnyListOptions {
  const { queryKey } = options;
  // A key that names no product has no cursor or queued writes for the sync rules to read.
  const entityType = productTypeOf(queryKey);
  if (!entityType) return options;
  const synced = scope ? { staleTime: syncStaleTime, ...options } : { ...options };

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
      const read = async () => readList({ client, queryKey, meta, signal: neverAborted });
      const keepPending = (list: List) => keepPendingRows(client, queryKey, list, pendingAtStart, pendingRows(client, entityType, startedAt));
      return scope ? readAgainstDeltas(client, read, keepPending, entityType, queryKey, scope) : keepPending(await read());
    },
  });
}
