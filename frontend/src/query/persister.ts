import type { DehydratedState, Query } from '@tanstack/react-query';
import type { PersistedClient, Persister, PersistQueryClientOptions } from '@tanstack/react-query-persist-client';
import { appConfig } from 'shared';
import { currentSchemaVersion } from 'shared/schema-evolution';
import { isRecord } from 'shared/utils/as-record';
import { chunks } from 'shared/utils/chunks';
import { sharedNamePrefix } from '~/lib/embedded-context';
import { reportCriticalError } from '~/lib/tracing';
import { entityTypeOf, migrateMutations, migrateQueryState, productTypeOf } from '~/query/cache-migration';
import { noteCacheChange, trackCacheWrite } from '~/query/cache-written';
import { getLocalUserDb, type LocalUserDatabase, type PersistedMetaRecord, type PersistedQueryRecord } from '~/query/local-user-db';
import { isPending } from '~/query/offline/mutation-queue';
import { hasStx, upgradePersistedMutation, withVariablesVersion } from '~/query/offline/mutation-variables';
import { isReleaseStale, markReleaseStale } from '~/query/schema-version-guard';
import { onPageHide } from '~/utils/on-page-hide';

type DehydratedQuery = DehydratedState['queries'][number];
type DehydratedMutation = DehydratedState['mutations'][number];

/** A stored queue with each mutation in the variables shape this release reads; one that cannot get there is left out. */
const inCurrentShape = (mutations: DehydratedMutation[]): DehydratedMutation[] =>
  mutations.flatMap((mutation) => upgradePersistedMutation(mutation) ?? []);

const sessionIdStorageKey = `${sharedNamePrefix}-tab-session-id`;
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

/** Stores a transient failure as an invalidated success: a restored error state shows with no refetch on mount. */
function storedState(state: DehydratedQuery['state']): DehydratedQuery['state'] {
  if (state.status !== 'error') return state;
  return { ...state, status: 'success', error: null, fetchStatus: 'idle', fetchFailureCount: 0, fetchFailureReason: null, isInvalidated: true };
}

/** A running sync write is stored paused and attempted, to resume as a replay: it may commit before the tab closes. */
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

/** Diff key of a stored query; `dataUpdateCount` tells apart two updates in the same millisecond. */
const versionOf = ({ dataUpdatedAt, dataUpdateCount, isInvalidated }: DehydratedQuery['state']) =>
  `${dataUpdatedAt}:${dataUpdateCount}:${isInvalidated}`;

function getTabSessionId(): string {
  let id = sessionStorage.getItem(sessionIdStorageKey);
  if (!id) {
    id = crypto.randomUUID();
    sessionStorage.setItem(sessionIdStorageKey, id);
  }
  return id;
}

const tabSessionId = getTabSessionId();
const hasWebLocks = typeof navigator !== 'undefined' && 'locks' in navigator;

/** Every release's tabs lock and query this name, so it never changes. */
const tabLockPrefix = `${sharedNamePrefix}-tab-open:`;

/** Holds this tab's lock until the tab closes: other tabs' restore reads it as this tab being open. */
function holdTabLock(): void {
  if (!hasWebLocks) return;
  void navigator.locks.request(`${tabLockPrefix}${tabSessionId}`, () => new Promise(() => {}));
}

/** Tab session ids currently holding a tab lock; null when undetectable. */
async function liveTabSessionIds(): Promise<Set<string> | null> {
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

const snapshotOf = (queries: DehydratedQuery[]) => JSON.stringify(queries.map(({ queryHash, state }) => [queryHash, versionOf(state)]));

/** Query churn is written at most once per interval; a change to the queue skips the wait. */
const persistThrottleMs = 1000;

/** Records per Dexie transaction in the lens migration. */
const migrationChunkSize = 200;

/** Key of the meta record, and the prefix of every query record and tab queue record. */
const cacheKey = 'rq';
const mutationRecordPrefix = `${cacheKey}:mut:`;
const tabMutationKey = `${mutationRecordPrefix}${tabSessionId}`;
/** queryHash to the last persisted `versionOf`, product queries only. */
const lastPersistedVersion = new Map<string, string>();
let lastBundledSnapshot = '';
let lastMutationsSnapshot = '';
let pendingClient: PersistedClient | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
/** True when `timer` is set for a queue change; later edits never postpone that timer. */
let queueWriteArmed = false;
/** The write under way. */
let flight: Promise<void> | null = null;
let flushAgain = false;
/** The state of each queued mutation the last save carried. */
let lastQueuedStates: DehydratedMutation['state'][] = [];
/** Bumped by `resetPersister`: after a bump, memory holds none of the stored cache until a restore reads it. */
let epoch = 0;
/** The epoch whose restore completed; flushes write only in it. */
let restoredEpoch = 0;

function resetTracker() {
  lastPersistedVersion.clear();
  lastBundledSnapshot = '';
  lastMutationsSnapshot = '';
  lastQueuedStates = [];
}

function queueChanged(mutations: DehydratedMutation[]): boolean {
  // A dehydrated mutation shares the live state object, which every dispatch replaces: a reference check suffices.
  const changed = mutations.length !== lastQueuedStates.length || mutations.some(({ state }, i) => state !== lastQueuedStates[i]);
  if (changed) lastQueuedStates = mutations.map(({ state }) => state);
  return changed;
}

/** The stored cache version: a missing one is this release's, and a string, from before the versions were numbered, is older than any. */
function storedCacheVersion({ clientCacheVersion }: PersistedMetaRecord): number {
  if (clientCacheVersion === undefined) return appConfig.clientCacheVersion;
  return typeof clientCacheVersion === 'number' ? clientCacheVersion : 0;
}

/** Whether a newer release wrote the stored cache: its cache version or its lens pointer is ahead of this release's. */
const isStoreAhead = (meta: PersistedMetaRecord): boolean =>
  storedCacheVersion(meta) > appConfig.clientCacheVersion || (meta.schemaVersion ?? currentSchemaVersion) > currentSchemaVersion;

/** Every tab's queue stays, and the meta record keeps the lens pointer a restore migrates the queues from. */
async function bustQueriesKeepMutations(db: LocalUserDatabase) {
  await db.transaction('rw', db.queries, db.meta, async () => {
    await db.queries.clear();
    const existing = await db.meta.get(cacheKey);
    if (existing) await db.meta.put({ ...existing, bundledQueries: [], clientCacheVersion: appConfig.clientCacheVersion });
  });
  resetTracker();
}

/** The lenses are idempotent: a pass cut short runs again safely. */
async function migrateCacheToCurrent(db: LocalUserDatabase, fromVersion: number) {
  const records = await db.queries.toArray();
  for (const chunk of chunks(records, migrationChunkSize)) {
    // Rewrites precede the write: Dexie transactions auto-commit on non-Dexie awaits and the lens chain is async.
    const rewritten: PersistedQueryRecord[] = [];
    for (const record of chunk) {
      const entityType = entityTypeOf(record.queryKey);
      if (!entityType) continue;
      rewritten.push({ ...record, state: await migrateQueryState(entityType, record.state, fromVersion) });
    }
    if (rewritten.length > 0) await db.queries.bulkPut(rewritten);
  }

  // Each tab's queue migrates too, after the variables upgrade. The lenses then find the rows under the keys this release reads.
  const mutationRecords = await db.meta.where('key').startsWith(mutationRecordPrefix).toArray();
  for (const record of mutationRecords) {
    await db.meta.put({ ...record, mutations: migrateMutations(inCurrentShape(record.mutations ?? []), fromVersion) });
  }

  const meta = await db.meta.get(cacheKey);
  if (!meta) return;
  const bundledQueries: DehydratedQuery[] = [];
  for (const query of meta.bundledQueries) {
    const entityType = entityTypeOf(query.queryKey);
    bundledQueries.push(entityType ? { ...query, state: await migrateQueryState(entityType, query.state, fromVersion) } : query);
  }
  // Final write advances the pointer atomically with the last rewritten data.
  await db.meta.put({ ...meta, bundledQueries, schemaVersion: currentSchemaVersion });
  console.debug(`[QueryPersister] Lens migration v${fromVersion} → v${currentSchemaVersion} complete`);
}

async function withMigrationLock(migrate: () => Promise<void>) {
  if (hasWebLocks) await navigator.locks.request(`cache-migration:${cacheKey}`, migrate);
  else await migrate();
}

/** Resolves true once the store holds the cache it took. */
async function flush(): Promise<boolean> {
  const client = pendingClient;
  pendingClient = null;
  // This write takes the newest cache: no throttled write is due.
  if (timer) clearTimeout(timer);
  timer = null;
  queueWriteArmed = false;
  if (!client) return false;

  if (isReleaseStale()) return false;

  const db = getLocalUserDb();
  if (!db) return false;
  // Until the restore after a reset, memory holds no stored cache: a write would delete the stored queue.
  if (restoredEpoch !== epoch) return false;

  try {
    // A newer release may have written the store since this one booted; the broadcast can lose the race to the first write.
    const existing = await db.meta.get(cacheKey);
    if (existing && isStoreAhead(existing)) {
      markReleaseStale();
      console.debug('[QueryPersister] A newer release wrote the store, persisting disabled');
      return false;
    }

    const { queries } = client.clientState;
    const { timestamp } = client;
    const mutations = client.clientState.mutations.map((mutation) =>
      withVariablesVersion({ ...mutation, meta: storedMeta(mutation.meta), state: storedMutationState(mutation.state) }),
    );

    const productQueries: DehydratedQuery[] = [];
    const bundledQueries: DehydratedQuery[] = [];
    for (const query of queries) {
      const stored = { ...query, meta: storedMeta(query.meta), state: storedState(query.state) };
      if (productTypeOf(query.queryKey)) productQueries.push(stored);
      else bundledQueries.push(stored);
    }

    const upserts: PersistedQueryRecord[] = [];
    const currentHashes = new Set<string>();

    for (const { queryHash, queryKey, state } of productQueries) {
      currentHashes.add(queryHash);
      if (lastPersistedVersion.get(queryHash) === versionOf(state)) continue;
      upserts.push({ id: `${cacheKey}:${queryHash}`, queryHash, queryKey, state, dataUpdatedAt: state.dataUpdatedAt });
    }

    const removedHashes = [...lastPersistedVersion.keys()].filter((hash) => !currentHashes.has(hash));
    const removals = removedHashes.map((hash) => `${cacheKey}:${hash}`);

    const bundledSnapshot = snapshotOf(bundledQueries);
    const bundledChanged = bundledSnapshot !== lastBundledSnapshot;

    // Each tab writes its queue to a record of its own: no tab overwrites another tab's queue.
    const mutationsSnapshot = JSON.stringify(mutations);
    const mutationsChanged = mutationsSnapshot !== lastMutationsSnapshot;

    const hasProductChanges = upserts.length > 0 || removals.length > 0;
    if (hasProductChanges || bundledChanged || mutationsChanged) {
      await db.transaction('rw', db.queries, db.meta, async () => {
        if (upserts.length > 0) await db.queries.bulkPut(upserts);
        if (removals.length > 0) await db.queries.bulkDelete(removals);
        if (mutationsChanged) {
          if (mutations.length === 0) await db.meta.delete(tabMutationKey);
          else await db.meta.put({ key: tabMutationKey, timestamp, mutations, bundledQueries: [] });
        }
        await db.meta.put({
          key: cacheKey,
          timestamp,
          clientCacheVersion: appConfig.clientCacheVersion,
          schemaVersion: currentSchemaVersion,
          bundledQueries,
        });
      });
      // Trackers advance only after a commit to the database still bound: the next flush retries a failed write.
      if (getLocalUserDb() === db) {
        for (const { queryHash, state } of upserts) lastPersistedVersion.set(queryHash, versionOf(state));
        for (const hash of removedHashes) lastPersistedVersion.delete(hash);
        lastBundledSnapshot = bundledSnapshot;
        lastMutationsSnapshot = mutationsSnapshot;
      }

      console.debug(
        `[QueryPersister] Wrote ${upserts.length} product changed, removed ${removals.length}, ` +
          `${bundledChanged ? `${bundledQueries.length} bundled` : 'bundle unchanged'}` +
          `${mutationsChanged ? `, ${mutations.length} paused mutations (tab record)` : ''}`,
      );
    }
    return true;
  } catch (error) {
    console.error('[QueryPersister] Failed to persist client:', error);
    return false;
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
        await trackCacheWrite(flush);
      } while (flushAgain);
    } finally {
      flight = null;
    }
  })();
  return flight;
}

/** Survives browser restarts until sign-out deletes the user's database; signed out, operations do nothing. */
export const persister = {
  persistClient: async (client: PersistedClient) => {
    if (!getLocalUserDb()) return;
    pendingClient = client;
    noteCacheChange();
    // A queue change waits one task: its mutation's optimistic rows, set in this task, join the same transaction.
    if (queueChanged(client.clientState.mutations) && !queueWriteArmed) {
      if (timer) clearTimeout(timer);
      timer = setTimeout(requestFlush, 0);
      queueWriteArmed = true;
    } else if (!timer) timer = setTimeout(requestFlush, persistThrottleMs);
  },

  /** Writes any pending change now, or after the write in flight. */
  flush: requestFlush,

  restoreClient: async (): Promise<PersistedClient | undefined> => {
    const db = getLocalUserDb();
    if (!db) return undefined;
    const startedIn = epoch;
    // A reset while this read ran cleared the memory it would fill: the restore that follows the reset reads again.
    const restored = (client?: PersistedClient) => {
      if (epoch !== startedIn) return undefined;
      restoredEpoch = epoch;
      return client;
    };
    try {
      let meta = await db.meta.get(cacheKey);
      if (!meta) return restored();

      // A newer tab or a rollback deploy wrote the store: this release stops persisting and reads none of it.
      if (isStoreAhead(meta)) {
        markReleaseStale();
        return undefined;
      }

      // An older cache version wipes the cached queries and keeps the queued mutations.
      if (storedCacheVersion(meta) < appConfig.clientCacheVersion) {
        await bustQueriesKeepMutations(db);
        meta = (await db.meta.get(cacheKey)) ?? meta;
      }

      // A lens pointer behind the release upgrades the rows and queued mutations; a missing one seeds current.
      if ((meta.schemaVersion ?? currentSchemaVersion) < currentSchemaVersion) {
        await withMigrationLock(async () => {
          // Re-read after acquiring the lock; another tab may have migrated.
          const fresh = await db.meta.get(cacheKey);
          const freshPointer = fresh?.schemaVersion ?? currentSchemaVersion;
          if (freshPointer < currentSchemaVersion) await migrateCacheToCurrent(db, freshPointer);
        });
        meta = (await db.meta.get(cacheKey)) ?? meta;
      }

      const productRecords = await db.queries.toArray();
      for (const { queryHash, state } of productRecords) lastPersistedVersion.set(queryHash, versionOf(state));

      const { bundledQueries } = meta;
      lastBundledSnapshot = snapshotOf(bundledQueries);

      const allQueries: DehydratedQuery[] = [
        ...productRecords.map(({ queryHash, queryKey, state, dataUpdatedAt }) => ({ queryHash, queryKey, state, dehydratedAt: dataUpdatedAt })),
        ...bundledQueries,
      ];

      // Takes over closed tabs' queues, found by lock or by age when locks cannot be read; a live tab keeps its queue.
      const live = await liveTabSessionIds();
      // The move and the delete share one transaction: a tab closed before its first write loses no queued mutation.
      const tabMutations = await db.transaction('rw', db.meta, async () => {
        const records = await db.meta.where('key').startsWith(mutationRecordPrefix).toArray();
        const own = records.find((record) => record.key === tabMutationKey)?.mutations ?? [];
        const orphaned = records.filter(({ key, timestamp }) => {
          if (key === tabMutationKey) return false;
          return live ? !live.has(key.slice(mutationRecordPrefix.length)) : timestamp < Date.now() - orphanMaxAgeMs;
        });
        if (orphaned.length === 0) return own;
        const absorbed = [...own, ...orphaned.flatMap((record) => record.mutations ?? [])];
        await db.meta.bulkDelete(orphaned.map((record) => record.key));
        await db.meta.put({ key: tabMutationKey, timestamp: Date.now(), mutations: absorbed, bundledQueries: [] });
        return absorbed;
      });

      return restored({
        timestamp: meta.timestamp,
        // Must equal the provider's empty buster or TanStack drops the restore; `clientCacheVersion` busts the cache.
        buster: '',
        clientState: { queries: allQueries, mutations: inCurrentShape(tabMutations) },
      });
    } catch (error) {
      console.error('[QueryPersister] Failed to restore client:', error);
      reportCriticalError('persister.restore_failed', error);
      return undefined;
    }
  },

  /** TanStack calls this on a cache that fails to hydrate: the queries go, the queued mutations stay. */
  removeClient: async () => {
    const db = getLocalUserDb();
    if (!db) {
      resetTracker();
      return;
    }
    try {
      await bustQueriesKeepMutations(db);
    } catch (error) {
      console.error('[QueryPersister] Failed to remove client:', error);
    }
  },
} satisfies Persister & { flush: () => Promise<void> };

/** No age limit: an expired restore would delete queued writes too; the persister guards the cache's lifetime. */
export const persistOptions: Omit<PersistQueryClientOptions, 'queryClient'> = {
  persister,
  maxAge: Number.POSITIVE_INFINITY,
  dehydrateOptions: {
    // A sync write persists until it settles: cut off by a close, reload or lost session, it replays on restore.
    // Another pending mutation may hold streaming data the store cannot clone.
    shouldDehydrateMutation: (mutation) => mutation.state.isPaused || (isPending(mutation) && hasStx(mutation.state.variables)),
    shouldDehydrateQuery: shouldPersistQuery,
  },
};

// The throttle holds back up to a second of query churn: a hidden page writes it now, best effort.
onPageHide(() => void persister.flush());

/** Forgets what the persister wrote and stops its writes until the next restore. */
export function resetPersister(): void {
  resetTracker();
  epoch++;
}

holdTabLock();
