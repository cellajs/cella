import { type DehydratedState, type DehydrateOptions, dehydrate, hydrate, type Query, type QueryClient } from '@tanstack/react-query';
import { appConfig } from 'shared';
import { currentSchemaVersion } from 'shared/schema-evolution';
import { isRecord } from 'shared/utils/as-record';
import { chunks } from 'shared/utils/chunks';
import { sharedNamePrefix } from '~/lib/embedded-context';
import { reportCriticalError } from '~/lib/tracing';
import { entityTypeOf, migrateMutations, migrateQueryState } from '~/query/cache-migration';
import { cacheWriteRecords, onCacheWriteRecord } from '~/query/idb-kv-storage';
import { getLocalUserDb, type LocalUserDatabase, type PersistedMetaRecord, type PersistedQueryRecord } from '~/query/local-user-db';
import { isReleaseStale, markReleaseStale } from '~/query/stale-release';
import { hasStx, upgradePersistedMutation, withVariablesVersion } from '~/query/writes/mutation-variables';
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

/** Tabs of every release version lock and query this name, so it never changes. */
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

/** Query churn is written at most once per interval; a change to the queue skips the wait. */
const persistThrottleMs = 1000;

/** Records per Dexie transaction in the lens migration. */
const migrationChunkSize = 200;

/** Key of the meta record, and the prefix of every query record and tab queue record. */
const cacheKey = 'rq';
const mutationRecordPrefix = `${cacheKey}:mut:`;
const tabMutationKey = `${mutationRecordPrefix}${tabSessionId}`;
/** queryHash to the last persisted `versionOf`. */
const lastPersistedVersion = new Map<string, string>();
let lastMutationsSnapshot = '';
/** The client the store is written from, with its cache subscriptions: from a completed restore until `resetPersister`. */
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
  lastPersistedVersion.clear();
  lastMutationsSnapshot = '';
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
    // Rewritten field by field: a field of an older layout goes with its queries.
    if (existing) {
      const { timestamp, schemaVersion } = existing;
      await db.meta.put({ key: cacheKey, timestamp, schemaVersion, clientCacheVersion: appConfig.clientCacheVersion });
    }
  });
  resetTracker();
}

/**
 * Migrate cached rows and mutation variables in chunks. The lenses are idempotent: a pass cut short runs again
 * safely. The schema pointer advances only in the final metadata write.
 */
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

  // Each tab's queue migrates too, after the variables upgrade: the lenses then find the rows under the keys this release reads.
  const mutationRecords = await db.meta.where('key').startsWith(mutationRecordPrefix).toArray();
  for (const record of mutationRecords) {
    await db.meta.put({ ...record, mutations: migrateMutations(inCurrentShape(record.mutations ?? []), fromVersion) });
  }

  const meta = await db.meta.get(cacheKey);
  if (!meta) return;
  // Final write advances the pointer once every row is rewritten.
  await db.meta.put({ ...meta, schemaVersion: currentSchemaVersion });
  console.debug(`[QueryPersister] Lens migration v${fromVersion} → v${currentSchemaVersion} complete`);
}

async function withMigrationLock(migrate: () => Promise<void>) {
  if (hasWebLocks) await navigator.locks.request(`cache-migration:${cacheKey}`, migrate);
  else await migrate();
}

/** Writes the cache as it stands, when a change waits for a write. */
async function flush(): Promise<void> {
  // This write takes the newest cache: no throttled write is due.
  if (timer) clearTimeout(timer);
  timer = null;
  queueWriteArmed = false;
  const db = getLocalUserDb();
  if (!writeOwed || !source || !db || isReleaseStale()) return;
  writeOwed = false;
  const startedIn = epoch;

  // Taken in one step: a record on disk never describes rows its snapshot lacks.
  const records = [...cacheWriteRecords].flatMap(([key, record]) => (record.db === db ? [{ key, record }] : []));
  const { queries, mutations: queued } = dehydrate(source.queryClient, dehydrateOptions);
  const timestamp = Date.now();

  try {
    // A newer release may have written the store since this one booted; the broadcast can lose the race to the first write.
    const existing = await db.meta.get(cacheKey);
    if (existing && isStoreAhead(existing)) {
      markReleaseStale();
      console.debug('[QueryPersister] A newer release wrote the store, persisting disabled');
      return;
    }

    const upserts: PersistedQueryRecord[] = [];
    const currentHashes = new Set<string>();
    for (const query of queries) {
      currentHashes.add(query.queryHash);
      const state = storedState(query.state);
      if (lastPersistedVersion.get(query.queryHash) === versionOf(state)) continue;
      upserts.push({ ...query, id: `${cacheKey}:${query.queryHash}`, meta: storedMeta(query.meta), state });
    }
    const removedHashes = [...lastPersistedVersion.keys()].filter((hash) => !currentHashes.has(hash));

    const mutations = queued.map((mutation) =>
      withVariablesVersion({ ...mutation, meta: storedMeta(mutation.meta), state: storedMutationState(mutation.state) }),
    );
    // Each tab writes its queue to a record of its own: no tab overwrites another tab's queue.
    const mutationsSnapshot = JSON.stringify(mutations);
    const mutationsChanged = mutationsSnapshot !== lastMutationsSnapshot;

    if (upserts.length === 0 && removedHashes.length === 0 && records.length === 0 && !mutationsChanged) return;
    await db.transaction('rw', db.queries, db.meta, db.kv, async () => {
      if (upserts.length > 0) await db.queries.bulkPut(upserts);
      if (removedHashes.length > 0) await db.queries.bulkDelete(removedHashes.map((hash) => `${cacheKey}:${hash}`));
      if (records.length > 0) await db.kv.bulkPut(records.map(({ key, record }) => ({ key, value: record.value })));
      if (mutationsChanged) {
        if (mutations.length === 0) await db.meta.delete(tabMutationKey);
        else await db.meta.put({ key: tabMutationKey, timestamp, mutations });
      }
      await db.meta.put({ key: cacheKey, timestamp, clientCacheVersion: appConfig.clientCacheVersion, schemaVersion: currentSchemaVersion });
    });
    // The trackers follow a committed write to the database still bound: the next flush retries a failed one.
    if (epoch === startedIn && getLocalUserDb() === db) {
      for (const { queryHash, state } of upserts) lastPersistedVersion.set(queryHash, versionOf(state));
      for (const hash of removedHashes) lastPersistedVersion.delete(hash);
      lastMutationsSnapshot = mutationsSnapshot;
      // A record set during the write waits for the next one.
      for (const { key, record } of records) if (cacheWriteRecords.get(key) === record) cacheWriteRecords.delete(key);
    }

    console.debug(
      `[QueryPersister] Wrote ${upserts.length} queries changed, removed ${removedHashes.length}, ${records.length} kv records` +
        `${mutationsChanged ? `, ${mutations.length} paused mutations (tab record)` : ''}`,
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

/** Notes that a write is owed and arms its timer: a mutation cache change's for the next task, any other within the throttle. */
function oweWrite(queue: boolean): void {
  if (!source) return;
  writeOwed = true;
  // A queue change waits one task: its mutation's optimistic rows, set in this task, join the same transaction.
  if (queue && !queueWriteArmed) {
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
  source = {
    queryClient,
    unsubscribe: () => {
      unsubscribeQueries();
      unsubscribeMutations();
    },
  };
  // A read that settled or a record set while the restore ran waits for a write that no later change may bring.
  oweWrite(false);
}

/** The stored cache, migrated, with this tab's queue and those of closed tabs; null when this release must not write the store. */
async function readStore(db: LocalUserDatabase): Promise<DehydratedState | null> {
  try {
    let meta = await db.meta.get(cacheKey);
    if (!meta) return { queries: [], mutations: [] };

    // A newer tab or a rollback deploy wrote the store: this release stops persisting and reads none of it.
    if (isStoreAhead(meta)) {
      markReleaseStale();
      return null;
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
    }

    const queryRecords = await db.queries.toArray();

    // Takes over closed tabs' queues, found by lock or by age when locks cannot be read; a live tab keeps its queue.
    const live = await liveTabSessionIds();
    // An orphaned queue moves under this tab's key in the transaction that deletes it: a tab closed before its first write loses none.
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
      await db.meta.put({ key: tabMutationKey, timestamp: Date.now(), mutations: absorbed });
      return absorbed;
    });

    return { queries: queryRecords.map(({ id: _id, ...query }) => query), mutations: inCurrentShape(tabMutations) };
  } catch (error) {
    console.error('[QueryPersister] Failed to restore client:', error);
    reportCriticalError('persister.restore_failed', error);
    return null;
  }
}

/**
 * Fills a client from the bound per-user database and writes its changes back from then on, until `resetPersister`: one
 * record per query, diffed by version, and one queue record per tab. A cache that fails to hydrate is discarded and its
 * queues kept; a store that could not be read, or that a newer version wrote, is never written.
 */
export async function restorePersistedCache(queryClient: QueryClient): Promise<void> {
  const db = getLocalUserDb();
  if (!db) return;
  const startedIn = epoch;
  const stored = await readStore(db);
  // A reset while this read ran cleared the memory it would fill: the restore that follows the reset reads again.
  if (!stored || epoch !== startedIn) return;

  for (const { queryHash, state } of stored.queries) lastPersistedVersion.set(queryHash, versionOf(state));
  try {
    hydrate(queryClient, stored);
  } catch (error) {
    // The queries go and the queues stay; the mutations hydrated before the failure resume.
    console.error('[QueryPersister] Failed to hydrate the cache, discarding its queries:', error);
    await bustQueriesKeepMutations(db).catch((bustError) => console.error('[QueryPersister] Failed to remove client:', bustError));
    if (epoch !== startedIn) return;
  }
  startWriting(queryClient);
}

/** Writes any pending change now, or after the write in flight. */
export const flushPersister = requestFlush;

// The throttle holds back up to a second of query churn: a hidden page writes it now, best effort.
onPageHide(() => void flushPersister());

onCacheWriteRecord(() => oweWrite(false));

/** Forgets what the persister wrote and stops its writes until the next restore. */
export function resetPersister(): void {
  source?.unsubscribe();
  source = null;
  if (timer) clearTimeout(timer);
  timer = null;
  queueWriteArmed = false;
  writeOwed = false;
  cacheWriteRecords.clear();
  resetTracker();
  epoch++;
}

holdTabLock();
