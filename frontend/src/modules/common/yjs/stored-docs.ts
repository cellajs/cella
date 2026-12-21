// review:unreviewed

import type { ProductEntityType } from 'shared';
import type * as Y from 'yjs';
import { warnOnStoragePressure } from '~/modules/common/yjs/storage-warning';
import { yDocKeyString } from '~/modules/common/yjs/tab-channel';
import {
  getLocalUserDb,
  type LocalUserDatabase,
  type ParkedYDocEntry,
  type ParkReason,
  type YDocEntry,
  type YDocKey,
  type YDocUpdateEntry,
} from '~/query/local-user-db';

/** Max wait for loading stored state before connecting the provider. */
export const storeLoadTimeoutMs = 5_000;
const trimDebounceMs = 2_000;
/** LRU eviction caps on stored documents and total bytes. */
export const maxStoredDocs = 200;
const maxStoredBytes = 50 * 1024 * 1024;
// Skip recently opened documents to avoid evicting one open in another browser tab.
const evictMinAgeMs = 60 * 60_000;
// Minimum interval between scheduled eviction passes.
const evictIntervalMs = 60_000;

/** Stored document metadata, ordered updates (base + deltas), and highest applied row id. */
export interface LoadedYDoc {
  entry: YDocEntry;
  updates: Uint8Array[];
  appliedUpTo: number;
}

type DocKeyPath = [ProductEntityType, string];
export const keyPath = (key: YDocKey): DocKeyPath => [key.entityType, key.entityId];
export const rowsOf = (db: LocalUserDatabase, key: YDocKey) => db.yDocUpdates.where('[entityType+entityId]').equals(keyPath(key));

let yjsModule: Promise<typeof Y> | undefined;
let yjsLoaded: typeof Y | undefined;
/** Synchronously returns the cached `yjs` module if already loaded. */
export const loadedYjs = () => yjsLoaded;
/** Lazy-loads `yjs` so boot-time storage helpers avoid bundling it eagerly. */
export const loadYjs = () => {
  yjsModule ??= import('yjs').then((module) => {
    yjsLoaded = module;
    return module;
  });
  return yjsModule;
};

export const noop = () => {};

interface StoredWriter {
  readonly key: YDocKey;
  readonly released: boolean;
  flush: () => Promise<void>;
}

/** Active or flushing writers in this browser tab. */
export const writers = new Set<StoredWriter>();
// In-flight park, drop, and proof tasks awaited by `flushYjsStore`.
const tasks = new Set<Promise<void>>();

export function track<T>(task: Promise<T>): Promise<T> {
  const settled = task.then(noop, noop);
  tasks.add(settled);
  void settled.then(() => tasks.delete(settled));
  return task;
}

/** Deletes metadata, base state, and updates; caller must hold a rw transaction over all three tables. */
export async function deleteStored(db: LocalUserDatabase, key: YDocKey) {
  await db.yDocs.delete(keyPath(key));
  await db.yDocStates.delete(keyPath(key));
  await rowsOf(db, key).delete();
}

// Reads base state and ordered update rows inside a transaction over `yDocStates` and `yDocUpdates`.
async function readStored(db: LocalUserDatabase, key: YDocKey): Promise<{ updates: Uint8Array[]; rows: YDocUpdateEntry[] }> {
  const base = await db.yDocStates.get(keyPath(key));
  // Compound index orders matching keys by primary key (insertion order).
  const rows = await rowsOf(db, key).toArray();
  return { updates: [...(base ? [base.state] : []), ...rows.map((row) => row.update)], rows };
}

/** Moves a stored document to `unsaveableYDocs`; caller must hold a rw transaction over all four tables. */
export async function parkStored(Yjs: typeof Y, db: LocalUserDatabase, entry: YDocEntry, reason: ParkReason, extra: Uint8Array[]) {
  const { updates } = await readStored(db, entry);
  const { entityType, entityId, tenantId, organizationId } = entry;
  const state = Yjs.mergeUpdates([...updates, ...extra]);
  const parked = { entityType, entityId, tenantId, organizationId, reason, state, at: Date.now() };
  const id = await db.unsaveableYDocs.add(parked);
  await deleteStored(db, entry);
  return { ...parked, id };
}

/** Loads a stored document from the bound user database; returns null if absent or unbound. */
export async function loadYDoc(key: YDocKey): Promise<LoadedYDoc | null> {
  const db = getLocalUserDb();
  if (!db) return null;
  return db.transaction('r', db.yDocs, db.yDocStates, db.yDocUpdates, async () => {
    const entry = await db.yDocs.get(keyPath(key));
    if (!entry) return null;
    const { updates, rows } = await readStored(db, key);
    return { entry, updates, appliedUpTo: rows.at(-1)?.id ?? 0 };
  });
}

/** Parks or deletes a stored document matching `seedId` directly from storage; returns null if nothing was parked. */
export function parkStoredYDoc(key: YDocKey, seedId: string, reason: ParkReason): Promise<ParkedYDocEntry | null> {
  const db = getLocalUserDb();
  if (!db) return Promise.resolve(null);
  return track(
    loadYjs().then((Yjs) =>
      db.transaction('rw', [db.yDocs, db.yDocStates, db.yDocUpdates, db.unsaveableYDocs], async () => {
        const entry = await db.yDocs.get(keyPath(key));
        if (entry?.seedId !== seedId) return null;
        if (entry.unsynced) return parkStored(Yjs, db, entry, reason, []);
        await deleteStored(db, key);
        return null;
      }),
    ),
  );
}

/** Resolves once all active writers and storage tasks complete. */
export async function flushYjsStore(): Promise<void> {
  await Promise.all([...[...writers].map((writer) => writer.flush()), ...tasks]);
}

const trimTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** Debounces compaction of `key` by `trimDebounceMs`. */
export function scheduleTrim(key: YDocKey) {
  const id = yDocKeyString(key);
  clearTimeout(trimTimers.get(id));
  trimTimers.set(
    id,
    setTimeout(() => {
      trimTimers.delete(id);
      void trimYDoc(key).catch((error) => console.warn('[yjs-store] Trim failed', error));
    }, trimDebounceMs),
  );
}

/** Compacts synced update rows into the GC'd base snapshot while preserving unsynced `local` rows. */
export async function trimYDoc(key: YDocKey): Promise<void> {
  const db = getLocalUserDb();
  if (!db) return;
  const Yjs = await loadYjs();
  await db.transaction('rw', db.yDocs, db.yDocStates, db.yDocUpdates, async () => {
    const entry = await db.yDocs.get(keyPath(key));
    if (!entry) return;
    const base = await db.yDocStates.get(keyPath(key));
    const rows = await rowsOf(db, key).toArray();
    const folded = rows.filter((row) => row.local === 0);
    if (folded.length === 0) return;

    const doc = new Yjs.Doc({ gc: true });
    Yjs.transact(doc, () => {
      if (base) Yjs.applyUpdate(doc, base.state);
      for (const row of folded) Yjs.applyUpdate(doc, row.update);
    });
    // `encodeStateAsUpdate` retains pending structs dependent on unapplied local rows.
    const state = Yjs.encodeStateAsUpdate(doc);
    doc.destroy();

    await db.yDocStates.put({ ...key, state });
    await db.yDocUpdates.bulkDelete(folded.map((row) => row.id));
    const updateBytes = rows.filter((row) => row.local === 1).reduce((sum, row) => sum + row.update.byteLength, 0);
    await db.yDocs.put({ ...entry, bytes: state.byteLength + updateBytes, updateBytes, updatedAt: Date.now() });
  });
  scheduleEviction();
}

export async function relieveQuota(key: YDocKey) {
  await evictYDocs().catch(noop);
  await trimYDoc(key).catch(noop);
}

let lastEvictionAt = 0;
let evictionTimer: ReturnType<typeof setTimeout> | undefined;

/** Runs eviction immediately or after the remaining `evictIntervalMs` cooldown. */
export function scheduleEviction() {
  if (evictionTimer) return;
  const wait = Math.max(0, lastEvictionAt + evictIntervalMs - Date.now());
  evictionTimer = setTimeout(() => {
    evictionTimer = undefined;
    void evictYDocs().catch((error) => console.warn('[yjs-store] Eviction failed', error));
  }, wait);
}

const openKeys = () => new Set([...writers].filter((writer) => !writer.released).map((writer) => yDocKeyString(writer.key)));

/** Evicts least-recently-opened synced documents above configured count or byte caps. */
export async function evictYDocs(): Promise<void> {
  const db = getLocalUserDb();
  if (!db) return;
  lastEvictionAt = Date.now();
  const now = Date.now();
  const open = openKeys();
  const evictable = (entry: YDocEntry) => entry.unsynced === 0 && !open.has(yDocKeyString(entry)) && now - entry.lastOpenedAt > evictMinAgeMs;

  const entries = await db.yDocs.orderBy('lastOpenedAt').toArray();
  let count = entries.length;
  let bytes = entries.reduce((sum, entry) => sum + entry.bytes, 0);
  const victims: YDocEntry[] = [];
  for (const entry of entries) {
    if (!evictable(entry)) continue;
    if (count <= maxStoredDocs && bytes <= maxStoredBytes) break;
    victims.push(entry);
    count--;
    bytes -= entry.bytes;
  }

  if (victims.length > 0) {
    await db.transaction('rw', db.yDocs, db.yDocStates, db.yDocUpdates, async () => {
      for (const victim of victims) {
        // Re-check inside the transaction in case another browser tab opened or edited it.
        const entry = await db.yDocs.get(keyPath(victim));
        if (entry && evictable(entry) && entry.lastOpenedAt === victim.lastOpenedAt) await deleteStored(db, victim);
      }
    });
  }
  await warnOnStoragePressure({ limitsReached: count > maxStoredDocs || bytes > maxStoredBytes });
}

export const listUnsavedYDocs = (db: LocalUserDatabase) => db.yDocs.filter((entry) => entry.unsynced === 1).toArray();
