// review:unreviewed

import { type DehydratedState, type DehydrateOptions, dehydrate, hydrate, type Query, type QueryClient } from '@tanstack/react-query';
import { appConfig } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import { sharedNamePrefix } from '~/lib/embedded-context';
import { captureHandledError } from '~/lib/monitoring';
import { storeFrameQueue, takeFrameQueues } from '~/query/frame-storage';
import { productTypeOf } from '~/query/lists/create-query-keys';
import { getLocalUserDb, type LocalUserDatabase, type PersistedMetaEntry, type PersistedQueryEntry } from '~/query/local-user-db';
import { resetSyncCheckpoint, restoreSyncCheckpoint, type SyncCheckpoint, syncStore } from '~/query/sync/sync-store';
import type { DehydratedMutation, DehydratedQuery } from '~/query/types';
import { hasStx, isFromNewerRelease, upgradePersistedMutation, withVariablesVersion } from '~/query/writes/mutation-variables';
import { isReleaseStale, setReleaseStale } from '~/service-worker/app-update';
import { onPageHide } from '~/utils/on-page-hide';

/** A stored queue with each mutation in the variables shape this release reads; one that cannot get there is left out. */
const inCurrentShape = (mutations: DehydratedMutation[]): DehydratedMutation[] =>
  mutations.flatMap((mutation) => upgradePersistedMutation(mutation) ?? []);

const browserTabIdStorageKey = `${sharedNamePrefix}-tab-session-id`;
const orphanMaxAgeMs = 2 * 60 * 60 * 1000;

/** True for a failure that says nothing about the data; another 4xx, such as a 404, may mean the data is gone. */
function isTransientFailure(error: unknown): boolean {
  const status = isRecord(error) ? error.status : undefined;
  return typeof status !== 'number' || status >= 500 || status === 408 || status === 429;
}

/** Server data persists unless `meta.persist` is false; a transient refetch failure keeps the stored copy. */
export const shouldPersistQuery = ({ state, meta }: Query): boolean =>
  (state.status === 'success' || (state.status === 'error' && state.data !== undefined && isTransientFailure(state.error))) &&
  meta?.persist !== false;

const dehydrateOptions = {
  // A sync write persists until it settles: cut off by a close, reload or lost session, it replays on restore.
  // Another pending mutation may hold streaming data the store cannot clone.
  shouldDehydrateMutation: (mutation) => mutation.state.isPaused || (mutation.state.status === 'pending' && hasStx(mutation.state.variables)),
  shouldDehydrateQuery: shouldPersistQuery,
} satisfies DehydrateOptions;

/** Stores a transient failure as an invalidated success: a restored error state shows with no refetch on mount. */
function storedState(state: DehydratedQuery['state']): DehydratedQuery['state'] {
  if (state.status !== 'error') return state;
  return { ...state, status: 'success', error: null, fetchStatus: 'idle', fetchFailureCount: 0, fetchFailureReason: null, isInvalidated: true };
}

/** A running sync write is stored paused and attempted, to resume as a replay: it may commit before the browser tab closes. */
function storedMutationState(state: DehydratedMutation['state']): DehydratedMutation['state'] {
  if (state.isPaused) return state;
  return { ...state, isPaused: true, failureCount: Math.max(state.failureCount, 1) };
}

/** Drops a function `suppressGlobalErrorToast`, which the store refuses; a replay that fails toasts globally. */
function storedMeta(meta: DehydratedQuery['meta']): DehydratedQuery['meta'] {
  if (typeof meta?.suppressGlobalErrorToast !== 'function') return meta;
  const { suppressGlobalErrorToast: _rule, ...stored } = meta;
  return stored;
}

const storedMutations = (queued: DehydratedMutation[]): DehydratedMutation[] =>
  queued.map((mutation) => withVariablesVersion({ ...mutation, meta: storedMeta(mutation.meta), state: storedMutationState(mutation.state) }));

/** Diff key of a stored query; `dataUpdateCount` tells apart two updates in the same millisecond. */
const stateKeyOf = ({ dataUpdatedAt, dataUpdateCount, isInvalidated }: DehydratedQuery['state']) =>
  `${dataUpdatedAt}:${dataUpdateCount}:${isInvalidated}`;

/**
 * Names the rows a stored query holds: two browser tabs with the same rows give them the same name. `seq` is left out, because
 * the tab that made an edit still holds the row's earlier one.
 */
async function contentHashOf(data: unknown): Promise<string> {
  const text = JSON.stringify(data, (key, value) => (key === 'seq' ? undefined : value));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest, 0, 8), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function getBrowserTabId(): string {
  let id = sessionStorage.getItem(browserTabIdStorageKey);
  if (!id) {
    id = crypto.randomUUID();
    sessionStorage.setItem(browserTabIdStorageKey, id);
  }
  return id;
}

const browserTabId = getBrowserTabId();
const hasWebLocks = typeof navigator !== 'undefined' && 'locks' in navigator;

/** Browser tabs of every release version lock and query this name, so it never changes. */
const tabLockPrefix = `${sharedNamePrefix}-tab-open:`;

/** Holds this browser tab's lock until the tab closes: other tabs' restore reads it as this tab being open. */
function holdTabLock(): void {
  if (!hasWebLocks) return;
  void navigator.locks.request(`${tabLockPrefix}${browserTabId}`, () => new Promise(() => {}));
}

/** Browser tab ids currently holding a tab lock; null when undetectable. */
async function openBrowserTabIds(): Promise<Set<string> | null> {
  if (!hasWebLocks) return null;
  try {
    const { held } = await navigator.locks.query();
    return new Set(
      (held ?? [])
        .map((lock) => lock.name ?? '')
        .filter((name) => name.startsWith(tabLockPrefix))
        .map((name) => name.slice(tabLockPrefix.length)),
    );
  } catch {
    return null;
  }
}

/** Query churn is written at most once per interval; a change to the queue skips the wait. */
const persistThrottleMs = 1000;

/** Key of the meta entry, and the prefix of every query entry and tab queue entry. */
const cacheKey = 'rq';
const mutationEntryPrefix = `${cacheKey}:mut:`;
const tabMutationKey = `${mutationEntryPrefix}${browserTabId}`;
/** By query hash, the stored copy as this browser tab last read or wrote it. */
const lastPersisted = new Map<string, { stateKey: string; contentHash?: string }>();
let lastMutationsSnapshot = '';
let lastSyncCheckpoint: SyncCheckpoint | null = null;
/** The client the store is written from, set from a completed restore until `resetPersister`. */
let source: { queryClient: QueryClient; unsubscribe: () => void } | null = null;
/** Whether a change waits for a write; a failed write leaves it set for the next one. */
let writeOwed = false;
let timer: ReturnType<typeof setTimeout> | null = null;
/** True when `timer` is set for a queue change; later edits never postpone that timer. */
let queueWriteArmed = false;
/** The write under way. */
let flight: Promise<void> | null = null;
let flushAgain = false;
/** Bumped by `resetPersister`: a restore read under way then fills nothing, and a write under way records nothing. */
let epoch = 0;

function resetTracker() {
  lastPersisted.clear();
  lastMutationsSnapshot = '';
  lastSyncCheckpoint = null;
}

/** The stored cache version: a missing one is this release's, and a string, from before the versions were numbered, is older than any. */
function storedCacheVersion({ clientCacheVersion }: PersistedMetaEntry): number {
  if (clientCacheVersion === undefined) return appConfig.clientCacheVersion;
  return typeof clientCacheVersion === 'number' ? clientCacheVersion : 0;
}

/** Whether a newer release wrote the stored cache: its cache version is ahead of this release's. */
const isStoreAhead = (meta: PersistedMetaEntry): boolean => storedCacheVersion(meta) > appConfig.clientCacheVersion;

/** Every browser tab's queue stays. */
async function bustQueriesKeepMutations(db: LocalUserDatabase) {
  await db.transaction('rw', db.queries, db.meta, async () => {
    await db.queries.clear();
    const existing = await db.meta.get(cacheKey);
    // Rewritten field by field: a field of an older layout goes with its queries.
    if (existing) {
      await db.meta.put({ key: cacheKey, timestamp: existing.timestamp, clientCacheVersion: appConfig.clientCacheVersion });
    }
  });
  resetTracker();
}

/** Replaces this browser tab's stored queue; a write only a newer release can read stays for that release. */
async function putQueue(db: LocalUserDatabase, timestamp: number, queued: DehydratedMutation[]): Promise<void> {
  const stored = (await db.meta.get(tabMutationKey))?.mutations ?? [];
  const mutations = [...stored.filter(isFromNewerRelease), ...queued];
  if (mutations.length === 0) await db.meta.delete(tabMutationKey);
  else await db.meta.put({ key: tabMutationKey, timestamp, mutations });
}

/** The writes every browser tab of this user still has to send. */
export async function countStoredWrites(db: LocalUserDatabase): Promise<number> {
  const entries = await db.meta.where('key').startsWith(mutationEntryPrefix).toArray();
  return entries.reduce((count, { mutations = [] }) => count + mutations.length, 0);
}

/** Writes the cache as it stands, when a change waits for a write. */
async function flush(): Promise<void> {
  // This write takes the newest cache: no throttled write is due.
  if (timer) clearTimeout(timer);
  timer = null;
  queueWriteArmed = false;
  const db = getLocalUserDb();
  if (!writeOwed || !source || !db) return;
  writeOwed = false;
  const startedIn = epoch;

  // Taken in one step: the checkpoint on disk never describes rows its snapshot lacks.
  const sync = syncStore.getState();
  const { queries, mutations: queued } = dehydrate(source.queryClient, dehydrateOptions);
  const timestamp = Date.now();

  try {
    // A newer release may have written the store since this one booted; the broadcast can lose the race to the first write.
    const existing = await db.meta.get(cacheKey);
    if (existing && isStoreAhead(existing)) setReleaseStale();
    // A stale release saves its own queue alone: the queries, the kv entries and the meta entry are the newer release's.
    const queueOnly = isReleaseStale();

    const upserts: PersistedQueryEntry[] = [];
    const contentHashes: Record<string, string> = {};
    await Promise.all(
      queries.map(async (query) => {
        const state = storedState(query.state);
        const last = lastPersisted.get(query.queryHash);
        let contentHash = last?.contentHash;
        if (last?.stateKey !== stateKeyOf(state)) {
          contentHash = productTypeOf(query.queryKey) ? await contentHashOf(state.data) : undefined;
          upserts.push({ ...query, id: `${cacheKey}:${query.queryHash}`, meta: storedMeta(query.meta), state, contentHash });
        }
        // An invalidated query is left out: another browser tab may have stored the same rows as fresh.
        if (contentHash && !state.isInvalidated) contentHashes[query.queryHash] = contentHash;
      }),
    );
    const held = new Set(queries.map(({ queryHash }) => queryHash));
    const removedHashes = [...lastPersisted.keys()].filter((hash) => !held.has(hash));

    const mutations = storedMutations(queued);
    // Each browser tab writes its queue to an entry of its own: no tab overwrites another tab's queue.
    const mutationsSnapshot = JSON.stringify(mutations);
    const mutationsChanged = mutationsSnapshot !== lastMutationsSnapshot;

    if (queueOnly) {
      if (!mutationsChanged) return;
      await db.transaction('rw', db.meta, () => putQueue(db, timestamp, mutations));
      if (epoch === startedIn && getLocalUserDb() === db) lastMutationsSnapshot = mutationsSnapshot;
      console.debug(`[QueryPersister] A newer release wrote the per-user database: wrote ${mutations.length} paused mutations (tab entry) alone`);
      return;
    }

    if (upserts.length === 0 && removedHashes.length === 0 && sync === lastSyncCheckpoint && !mutationsChanged) return;
    await db.transaction('rw', db.queries, db.meta, async () => {
      if (upserts.length > 0) await db.queries.bulkPut(upserts);
      if (removedHashes.length > 0) await db.queries.bulkDelete(removedHashes.map((hash) => `${cacheKey}:${hash}`));
      if (mutationsChanged) await putQueue(db, timestamp, mutations);
      await db.meta.put({ key: cacheKey, timestamp, clientCacheVersion: appConfig.clientCacheVersion, sync, contentHashes });
    });
    // The trackers follow a committed write to the database still bound: the next flush retries a failed one.
    if (epoch === startedIn && getLocalUserDb() === db) {
      for (const { queryHash, state, contentHash } of upserts) lastPersisted.set(queryHash, { stateKey: stateKeyOf(state), contentHash });
      for (const hash of removedHashes) lastPersisted.delete(hash);
      lastMutationsSnapshot = mutationsSnapshot;
      lastSyncCheckpoint = sync;
    }

    console.debug(
      `[QueryPersister] Wrote ${upserts.length} queries changed, removed ${removedHashes.length}` +
        `${mutationsChanged ? `, ${mutations.length} paused mutations (tab entry)` : ''}`,
    );
  } catch (error) {
    if (epoch === startedIn) writeOwed = true;
    console.error('[QueryPersister] Failed to persist client:', error);
  }
}

/** Starts a write, or repeats the write in flight once it ends; settles once no write is under way. */
function requestFlush(): Promise<void> {
  if (flight) {
    flushAgain = true;
    return flight;
  }
  flight = (async () => {
    try {
      do {
        flushAgain = false;
        await flush();
      } while (flushAgain);
    } finally {
      flight = null;
    }
  })();
  return flight;
}

function oweWrite(queueChanged: boolean): void {
  if (!source) return;
  writeOwed = true;
  // A queue change waits one task: its mutation's optimistic rows, set in this task, join the same transaction.
  if (queueChanged && !queueWriteArmed) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(requestFlush, 0);
    queueWriteArmed = true;
  } else if (!timer) timer = setTimeout(requestFlush, persistThrottleMs);
}

const isCacheChange = (type: string) => type === 'added' || type === 'removed' || type === 'updated';

function startWriting(queryClient: QueryClient): void {
  const unsubscribeQueries = queryClient.getQueryCache().subscribe(({ type }) => {
    if (isCacheChange(type)) oweWrite(false);
  });
  const unsubscribeMutations = queryClient.getMutationCache().subscribe(({ type }) => {
    if (isCacheChange(type)) oweWrite(true);
  });
  const unsubscribeSync = syncStore.subscribe(() => oweWrite(false));
  source = {
    queryClient,
    unsubscribe: () => {
      unsubscribeQueries();
      unsubscribeMutations();
      unsubscribeSync();
    },
  };
  // A read that settled or a checkpoint set while the restore ran waits for a write that no later change may bring.
  oweWrite(false);
}

type StoredCache = Pick<DehydratedState, 'mutations'> & Pick<PersistedMetaEntry, 'sync' | 'contentHashes'> & { queries: PersistedQueryEntry[] };

/** The stored cache with the queues of this browser tab and closed tabs; null when the read failed, after which nothing is written. */
async function readStore(db: LocalUserDatabase): Promise<StoredCache | null> {
  try {
    const meta = await db.meta.get(cacheKey);
    if (!meta) return { queries: [], mutations: [] };

    // A newer browser tab or a rollback deploy wrote the per-user database: this release reads and writes its own queue alone.
    if (isStoreAhead(meta)) {
      setReleaseStale();
      const own = await db.meta.get(tabMutationKey);
      return { queries: [], mutations: inCurrentShape(own?.mutations ?? []) };
    }

    // An older cache version wipes the cached queries and keeps the queued mutations.
    if (storedCacheVersion(meta) < appConfig.clientCacheVersion) await bustQueriesKeepMutations(db);

    // Read in one transaction: the checkpoint is the one stored with these queries.
    const [queries, { sync, contentHashes } = {}] = await db.transaction('r', db.queries, db.meta, () =>
      Promise.all([db.queries.toArray(), db.meta.get(cacheKey)]),
    );

    // Takes over closed browser tabs' queues, found by lock or by age when locks cannot be read; an open tab keeps its queue.
    const openTabs = await openBrowserTabIds();
    // One transaction moves orphaned queues to this browser tab's key: none is lost if this tab closes before its first write.
    const tabMutations = await db.transaction('rw', db.meta, async () => {
      const entries = await db.meta.where('key').startsWith(mutationEntryPrefix).toArray();
      const own = entries.find((entry) => entry.key === tabMutationKey)?.mutations ?? [];
      const orphaned = entries.filter(({ key, timestamp }) => {
        if (key === tabMutationKey) return false;
        return openTabs ? !openTabs.has(key.slice(mutationEntryPrefix.length)) : timestamp < Date.now() - orphanMaxAgeMs;
      });
      if (orphaned.length === 0) return own;
      const absorbed = [...own, ...orphaned.flatMap((entry) => entry.mutations ?? [])];
      await db.meta.bulkDelete(orphaned.map((entry) => entry.key));
      await db.meta.put({ key: tabMutationKey, timestamp: Date.now(), mutations: absorbed });
      return absorbed;
    });

    return { queries, mutations: inCurrentShape(tabMutations), sync, contentHashes };
  } catch (error) {
    console.error('[QueryPersister] Failed to restore client:', error);
    captureHandledError('persister.restore_failed', error);
    return null;
  }
}

/** Fills a client from the bound per-user database and writes its changes back until `resetPersister`. */
export async function restorePersistedCache(queryClient: QueryClient): Promise<void> {
  const db = getLocalUserDb();
  if (!db) return;
  const startedIn = epoch;
  const stored = await readStore(db);
  // A reset while this read ran cleared the memory it would fill: the restore that follows the reset reads again.
  if (!stored || epoch !== startedIn) return;

  // The checkpoint speaks for the product queries its browser tab knew, as that tab knew them: any other comes back invalidated.
  // A query of no product goes stale by age.
  const known = restoreSyncCheckpoint(stored.sync) ? stored.contentHashes : undefined;
  const queries = stored.queries.map(({ id: _id, contentHash, ...query }): DehydratedQuery => {
    lastPersisted.set(query.queryHash, { stateKey: stateKeyOf(query.state), contentHash });
    const isKnown = contentHash !== undefined && known?.[query.queryHash] === contentHash;
    return isKnown || !productTypeOf(query.queryKey) ? query : { ...query, state: { ...query.state, isInvalidated: true } };
  });
  try {
    hydrate(queryClient, { queries, mutations: stored.mutations });
  } catch (error) {
    // The queries go and the queues stay; the mutations hydrated before the failure resume.
    console.error('[QueryPersister] Failed to hydrate the cache, discarding its queries:', error);
    await bustQueriesKeepMutations(db).catch((bustError) => console.error('[QueryPersister] Failed to remove client:', bustError));
    if (epoch !== startedIn) return;
  }
  startWriting(queryClient);
}

/** Fills the client of a platform's frame with its person's unsent writes, and stores each change of that queue alone. */
export function restoreFrameQueue(queryClient: QueryClient): void {
  const taken = takeFrameQueues();
  hydrate(queryClient, { queries: [], mutations: inCurrentShape(taken) });
  const unread = taken.filter(isFromNewerRelease);
  const store = () => {
    const { mutations } = dehydrate(queryClient, { ...dehydrateOptions, shouldDehydrateQuery: () => false });
    storeFrameQueue([...unread, ...storedMutations(mutations)]);
  };
  store();
  const unsubscribe = queryClient.getMutationCache().subscribe(({ type }) => {
    if (isCacheChange(type)) store();
  });
  source = { queryClient, unsubscribe };
}

/** Writes any pending change now, or after the write in flight. */
export const flushPersister = requestFlush;

// The throttle holds back up to a second of query churn: a hidden page writes it now, best effort.
onPageHide(() => void flushPersister());

/** Forgets what the persister wrote and the sync checkpoint, and stops its writes until the next restore. */
export function resetPersister(): void {
  source?.unsubscribe();
  source = null;
  if (timer) clearTimeout(timer);
  timer = null;
  queueWriteArmed = false;
  writeOwed = false;
  resetSyncCheckpoint();
  resetTracker();
  epoch++;
}

holdTabLock();
