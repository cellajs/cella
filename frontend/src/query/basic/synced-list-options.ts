import type { QueryClient, QueryKey, QueryMeta, SkipToken } from '@tanstack/react-query';
import { hierarchy, type ProductEntityType } from 'shared';
import { asRecord } from 'shared/utils/as-record';
import { isReadBudgetRefusal } from '~/lib/reported-budgets';
import { getEntityRangeFetch, rowOutsideRange, seqOf, syncChunkSize } from '~/query/basic/entity-query-registry';
import { getQueryItems, isInfiniteQueryData, isQueryData } from '~/query/basic/mutate-query';
import type { ItemData } from '~/query/basic/types';
import { productTypeOf } from '~/query/cache-migration';
import { isPending, rowIdsOfMutations } from '~/query/offline/mutation-queue';
import { deletedIdsOf } from '~/query/offline/mutation-variables';
import { excludingRangeReads, refetchRefusedAfterHold } from '~/query/realtime/fetch-prioritizer';
import { syncStore } from '~/query/realtime/sync-store';
import type { PageParam, QueryData } from '~/query/types';

/** Passed only for a home list or an org list spanning homes: a range row cannot be checked against a server filter. */
interface SyncedListScope {
  organizationId: string;
  tenantId: string;
  /** Absent for an org-homed list or a list that spans homes. */
  channelId?: string;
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

type List = QueryData<ItemData>;
type Read<TContext> = (context: TContext) => List | Promise<List>;

type ListOptions<T extends { queryKey: QueryKey }> = { queryKey: QueryKey; queryFn?: SkipToken | Read<ListReadContext<T['queryKey']>> };
type PagedListOptions<T extends { queryKey: QueryKey }> = {
  queryKey: QueryKey;
  getNextPageParam: unknown;
  queryFn?: SkipToken | Read<PageReadContext<T['queryKey']>>;
};
type AnyListOptions = ListOptions<{ queryKey: QueryKey }> | PagedListOptions<{ queryKey: QueryKey }>;

/** Query-core cancels a read that took the query's own signal once its last observer leaves, discarding the read. */
const neverAborted = new AbortController().signal;

/** The newest read's token per query hash: an older read's range loop stops once a newer read starts. */
const newestReads = new Map<string, object>();

/** Fails a read whose overlapped changes could not be read: the cache keeps its patched list, marked, with no toast. */
class OverlappedChangesError extends Error {}

/** Ids of rows with a pending mutation; `deleted` holds those a pending delete removes. */
interface PendingRows {
  ids: Set<string>;
  deleted: Set<string>;
}

function pendingRows(client: QueryClient, entityType: ProductEntityType): PendingRows {
  return { ids: rowIdsOfMutations(client, entityType, isPending), deleted: rowIdsOfMutations(client, entityType, isPending, deletedIdsOf) };
}

const union = (a: PendingRows, b: PendingRows): PendingRows => ({
  ids: new Set([...a.ids, ...b.ids]),
  deleted: new Set([...a.deleted, ...b.deleted]),
});

function fitsList(entityType: ProductEntityType, queryKey: QueryKey, row: ItemData): boolean {
  const { deletedAt } = asRecord(row);
  if (typeof deletedAt === 'string' && deletedAt.length > 0) return false;
  // A home key ends with its channel's id (`createEntityKeys`); a key that spans homes ends with its filters.
  const [, , , homeChannelId] = queryKey;
  return typeof homeChannelId !== 'string' || hierarchy.resolveDeepestAncestorId(entityType, row) === homeChannelId;
}

/** Applies a range read after `read`: range rows replace their copies and leave where they no longer fit. */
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

/** Reads the rows the scope's cursor moves past after `afterSeq`, until the cursor stops or `isCurrent` turns false. */
async function readOverlapped(
  entityType: ProductEntityType,
  scope: SyncedListScope,
  afterSeq: number,
  isCurrent: () => boolean,
): Promise<ItemData[]> {
  const rangeFetch = getEntityRangeFetch(entityType);
  const { organizationId, tenantId, channelId } = scope;
  const ranged = new Map<string, ItemData>();
  let fromSeq = afterSeq;
  let untilSeq = syncStore.getState().getScopeSeq(organizationId, channelId, entityType);

  while (rangeFetch && fromSeq < untilSeq && isCurrent()) {
    const query = { afterSeq: fromSeq, untilSeq, maxPageSize: syncChunkSize };
    const answer = await rangeFetch({ organizationId, tenantId, channelId, query }).catch((cause) => {
      throw new OverlappedChangesError('The changes a list read overlapped could not be read', { cause });
    });
    if (rowOutsideRange(answer.results, query)) throw new OverlappedChangesError('A range read answered rows outside its range');
    for (const row of answer.results) ranged.set(row.id, row);

    // After a full chunk, the next starts after its newest row: each row change has a position of its own.
    const full = answer.results.length >= syncChunkSize;
    const newest = Math.max(fromSeq, ...answer.results.flatMap((row) => seqOf(row) ?? []));
    if (full && newest === fromSeq) throw new OverlappedChangesError('A full range chunk carried no positions');
    fromSeq = full ? newest : untilSeq;
    // Changes may have arrived while the range was read.
    if (fromSeq >= untilSeq) untilSeq = syncStore.getState().getScopeSeq(organizationId, channelId, entityType);
  }
  return [...ranged.values()];
}

/** Marks the query once `list` is cached: a success clears any mark the queryFn set on its own result. */
function markOnceCached(client: QueryClient, queryHash: string, list: List): void {
  // A cache listener runs within the success that caches the read; a microtask from the queryFn runs before it.
  const unsubscribe = client.getQueryCache().subscribe((event) => {
    if (event.query.queryHash !== queryHash) return;
    const settled = event.type === 'updated' && (event.action.type === 'error' || (event.action.type === 'success' && !event.action.manual));
    if (event.type !== 'removed' && !settled) return;
    unsubscribe();
    if (event.query.state.data === list) event.query.invalidate();
  });
}

/**
 * Reads a canonical list and merges the changes it overlapped: caching the read would overwrite their patches.
 * @throws {OverlappedChangesError} When those changes cannot be read and the list has data; the cache keeps that data.
 */
async function readAgainstDeltas(
  client: QueryClient,
  read: () => Promise<List>,
  entityType: ProductEntityType,
  queryKey: QueryKey,
  scope: SyncedListScope,
): Promise<List> {
  const queryHash = client.defaultQueryOptions({ queryKey }).queryHash;
  const token = {};
  newestReads.set(queryHash, token);
  const isCurrent = () => newestReads.get(queryHash) === token && client.getQueryCache().get(queryHash)?.state.fetchStatus === 'fetching';

  try {
    const startCursor = syncStore.getState().getScopeSeq(scope.organizationId, scope.channelId, entityType);
    const data = await read();
    if (syncStore.getState().getScopeSeq(scope.organizationId, scope.channelId, entityType) <= startCursor) return data;
    // Holds the scope's other range reads: only one already in flight can move the cursor, and the loop reads on to it.
    const chase = () => readOverlapped(entityType, scope, startCursor, isCurrent);
    const rows = await excludingRangeReads(entityType, scope.organizationId, chase).catch((error) => {
      // A list with no data takes the read and a mark, the engine's answer to a range it cannot read.
      if (client.getQueryData(queryKey) !== undefined) throw error;
      markOnceCached(client, queryHash, data);
      return [];
    });
    return withRange(data, rows, (row) => fitsList(entityType, queryKey, row));
  } finally {
    if (newestReads.get(queryHash) === token) newestReads.delete(queryHash);
  }
}

/**
 * Each row of a mutation pending at the read's start or end keeps its cached copy; a row a delete removed stays out.
 * A whole list also takes back cached rows of those mutations the read lacks; a page does not, or every page would.
 */
function keepPendingRows(client: QueryClient, queryKey: QueryKey, read: List, atStart: PendingRows, atEnd: PendingRows, wholeList: boolean): List {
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
  if (!wholeList) return { ...read, results, totalSize: read.totalSize - hidden.size };

  const readIds = new Set(read.results.map(({ id }) => id));
  const takenBack = [...cachedRows.values()].filter(({ id }) => !readIds.has(id));
  return { ...read, results: [...takenBack, ...results], totalSize: read.totalSize + takenBack.length - hidden.size };
}

/** Rethrows; a list on screen that the read budget refused reads again once the budget has reads left. */
async function rereadWhenRefused(read: () => List | Promise<List>): Promise<List> {
  try {
    return await read();
  } catch (error) {
    if (isReadBudgetRefusal(error)) refetchRefusedAfterHold();
    throw error;
  }
}

/** A marked list is incomplete: it refetches on mount even when the global `refetchOnMount` is false. */
const refetchOnMount = true;

/** Adds the sync engine's read rules to a product list's options; a canonical list passes its `scope`. */
export function syncedListOptions<T extends ListOptions<T>>(options: T, scope?: SyncedListScope): T;
export function syncedListOptions<T extends PagedListOptions<T>>(options: T): T;
export function syncedListOptions(options: AnyListOptions, scope?: SyncedListScope): AnyListOptions {
  const { queryKey } = options;
  // A key that names no product has no cursor or queued writes for the sync rules to read.
  const entityType = productTypeOf(queryKey);
  if (!entityType) return options;

  if ('getNextPageParam' in options) {
    const { queryFn: readPage } = options;
    if (typeof readPage !== 'function') return options;
    return Object.assign(
      { ...options },
      {
        refetchOnMount,
        queryFn: async ({ client, meta, pageParam, direction }: Omit<PageReadContext<QueryKey>, 'queryKey' | 'signal'>) => {
          const pendingAtStart = pendingRows(client, entityType);
          const page = await rereadWhenRefused(() => readPage({ client, queryKey, meta, pageParam, direction, signal: neverAborted }));
          return keepPendingRows(client, queryKey, page, pendingAtStart, pendingRows(client, entityType), false);
        },
      },
    );
  }

  const { queryFn: readList } = options;
  if (typeof readList !== 'function') return options;
  return Object.assign(
    { ...options },
    {
      refetchOnMount,
      queryFn: async ({ client, meta }: Omit<ListReadContext<QueryKey>, 'queryKey' | 'signal'>) => {
        const pendingAtStart = pendingRows(client, entityType);
        const read = async () => readList({ client, queryKey, meta, signal: neverAborted });
        const list = await rereadWhenRefused(() => (scope ? readAgainstDeltas(client, read, entityType, queryKey, scope) : read()));
        return keepPendingRows(client, queryKey, list, pendingAtStart, pendingRows(client, entityType), true);
      },
    },
  );
}
