// review:unreviewed

import { liveQuery } from 'dexie';
import type { ProductEntityType, YjsDocRef } from 'shared';
import type * as Y from 'yjs';
import { warnOnStoragePressure } from '~/modules/common/yjs/storage-warning';
import { yDocKeyString } from '~/modules/common/yjs/tab-channel';
import {
  getLocalUserDb,
  type LocalUserDatabase,
  type ParkedYDocRecord,
  type ParkReason,
  subscribeLocalUserChange,
  type YDocKey,
  type YDocRecord,
  type YDocUpdateRecord,
} from '~/query/local-user-db';

/** The longest a load may hold up the provider's connect. */
export const storeLoadTimeoutMs = 5_000;
/** A trim waits this long for more rows: a burst of edits trims once. */
const trimDebounceMs = 2_000;
/** Eviction removes the least recently opened documents past this many, or past `maxStoredBytes` in all. */
export const maxStoredDocs = 200;
const maxStoredBytes = 50 * 1024 * 1024;
/** Eviction leaves a document opened within this window alone: another tab may hold it open. */
const evictMinAgeMs = 60 * 60_000;
/** Eviction runs at most this often after a first store or a trim. */
const evictIntervalMs = 60_000;

/** A stored document: its metadata, its base and update rows in order, and the newest row id. */
export interface LoadedYDoc {
  record: YDocRecord;
  updates: Uint8Array[];
  appliedUpTo: number;
}

/** A document whose edits no server holds: stored unsaved, or parked. */
export interface UnsavedYDoc extends YjsDocRef {
  /** Why the edits can never be saved, once parked; null while they are stored and wait for a server. */
  parkReason: ParkReason | null;
}

type DocKeyPath = [ProductEntityType, string];
export const keyPath = (key: YDocKey): DocKeyPath => [key.entityType, key.entityId];
export const rowsOf = (db: LocalUserDatabase, key: YDocKey) => db.yDocUpdates.where('[entityType+entityId]').equals(keyPath(key));

let yjsModule: Promise<typeof Y> | undefined;
let yjsLoaded: typeof Y | undefined;
/** Yjs once loaded, for what must read a document before its caller destroys it. */
export const loadedYjs = () => yjsLoaded;
/** Loads Yjs on first use: boot-time code reads this module, and a writer exists only once an editor loaded Yjs. */
export const loadYjs = () => {
  yjsModule ??= import('yjs').then((module) => {
    yjsLoaded = module;
    return module;
  });
  return yjsModule;
};

export const noop = () => {};

/** What eviction and a flush read of a writer. */
interface StoredWriter {
  readonly key: YDocKey;
  readonly released: boolean;
  flush: () => Promise<void>;
}

/** This tab's writers, open or still flushing. */
export const writers = new Set<StoredWriter>();
/** Parks, drops and proofs under way. */
const tasks = new Set<Promise<void>>();

export function track<T>(task: Promise<T>): Promise<T> {
  const settled = task.then(noop, noop);
  tasks.add(settled);
  void settled.then(() => tasks.delete(settled));
  return task;
}

/** Needs a `rw` transaction over the three tables it deletes from. */
export async function deleteStored(db: LocalUserDatabase, key: YDocKey) {
  await db.yDocs.delete(keyPath(key));
  await db.yDocStates.delete(keyPath(key));
  await rowsOf(db, key).delete();
}

/** A stored document's base and rows in order; inside a transaction over `yDocStates` and `yDocUpdates`. */
async function readStored(db: LocalUserDatabase, key: YDocKey): Promise<{ updates: Uint8Array[]; rows: YDocUpdateRecord[] }> {
  const base = await db.yDocStates.get(keyPath(key));
  // Rows of one key come in id order: the compound index orders equal keys by primary key.
  const rows = await rowsOf(db, key).toArray();
  return { updates: [...(base ? [base.state] : []), ...rows.map((row) => row.update)], rows };
}

/** Moves a stored document to `unsaveableYDocs`; inside a `rw` transaction over all four tables. */
export async function parkStored(Yjs: typeof Y, db: LocalUserDatabase, record: YDocRecord, reason: ParkReason, extra: Uint8Array[]) {
  const { updates } = await readStored(db, record);
  const { entityType, entityId, tenantId, organizationId } = record;
  const state = Yjs.mergeUpdates([...updates, ...extra]);
  const parked = { entityType, entityId, tenantId, organizationId, reason, state, at: Date.now() };
  const id = await db.unsaveableYDocs.add(parked);
  await deleteStored(db, record);
  return { ...parked, id };
}

/** The stored document, or null; null too when no database is bound. */
export async function loadYDoc(key: YDocKey): Promise<LoadedYDoc | null> {
  const db = getLocalUserDb();
  if (!db) return null;
  return db.transaction('r', db.yDocs, db.yDocStates, db.yDocUpdates, async () => {
    const record = await db.yDocs.get(keyPath(key));
    if (!record) return null;
    const { updates, rows } = await readStored(db, key);
    return { record, updates, appliedUpTo: rows.at(-1)?.id ?? 0 };
  });
}

/**
 * Parks the stored document of `generation` from stored state alone: the connection's document may be another history.
 * @returns The parked row; null when nothing was parked.
 */
export function parkStoredYDoc(key: YDocKey, generation: string, reason: ParkReason): Promise<ParkedYDocRecord | null> {
  const db = getLocalUserDb();
  if (!db) return Promise.resolve(null);
  return track(
    loadYjs().then((Yjs) =>
      db.transaction('rw', [db.yDocs, db.yDocStates, db.yDocUpdates, db.unsaveableYDocs], async () => {
        const record = await db.yDocs.get(keyPath(key));
        if (record?.generation !== generation) return null;
        if (record.unsynced) return parkStored(Yjs, db, record, reason, []);
        await deleteStored(db, key);
        return null;
      }),
    ),
  );
}

/** Resolves once every queued update is committed. */
export async function flushYjsStore(): Promise<void> {
  await Promise.all([...[...writers].map((writer) => writer.flush()), ...tasks]);
}

const trimTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** Trims a document `trimDebounceMs` after its last call. */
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

/** Folds the base and rows not `local` into a garbage-collected base; `local` rows stay: they are the outbox. */
export async function trimYDoc(key: YDocKey): Promise<void> {
  const db = getLocalUserDb();
  if (!db) return;
  const Yjs = await loadYjs();
  await db.transaction('rw', db.yDocs, db.yDocStates, db.yDocUpdates, async () => {
    const record = await db.yDocs.get(keyPath(key));
    if (!record) return;
    const base = await db.yDocStates.get(keyPath(key));
    const rows = await rowsOf(db, key).toArray();
    const folded = rows.filter((row) => row.local === 0);
    if (folded.length === 0) return;

    const doc = new Yjs.Doc({ gc: true });
    Yjs.transact(doc, () => {
      if (base) Yjs.applyUpdate(doc, base.state);
      for (const row of folded) Yjs.applyUpdate(doc, row.update);
    });
    // Structs waiting on a local row's structs are kept too: encoding includes pending structs.
    const state = Yjs.encodeStateAsUpdate(doc);
    doc.destroy();

    await db.yDocStates.put({ ...key, state });
    await db.yDocUpdates.bulkDelete(folded.map((row) => row.id));
    const updateBytes = rows.filter((row) => row.local === 1).reduce((sum, row) => sum + row.update.byteLength, 0);
    await db.yDocs.put({ ...record, bytes: state.byteLength + updateBytes, updateBytes, updatedAt: Date.now() });
  });
  scheduleEviction();
}

export async function relieveQuota(key: YDocKey) {
  await evictYDocs().catch(noop);
  await trimYDoc(key).catch(noop);
}

let lastEvictionAt = 0;
let evictionTimer: ReturnType<typeof setTimeout> | undefined;

/** Evicts now, or once `evictIntervalMs` passed since the last run. */
export function scheduleEviction() {
  if (evictionTimer) return;
  const wait = Math.max(0, lastEvictionAt + evictIntervalMs - Date.now());
  evictionTimer = setTimeout(() => {
    evictionTimer = undefined;
    void evictYDocs().catch((error) => console.warn('[yjs-store] Eviction failed', error));
  }, wait);
}

const openKeys = () => new Set([...writers].filter((writer) => !writer.released).map((writer) => yDocKeyString(writer.key)));

/** Deletes the least recently opened documents past the limits; unsaved and parked edits are never deleted. */
export async function evictYDocs(): Promise<void> {
  const db = getLocalUserDb();
  if (!db) return;
  lastEvictionAt = Date.now();
  const now = Date.now();
  const open = openKeys();
  const evictable = (record: YDocRecord) => record.unsynced === 0 && !open.has(yDocKeyString(record)) && now - record.lastOpenedAt > evictMinAgeMs;

  const records = await db.yDocs.orderBy('lastOpenedAt').toArray();
  let count = records.length;
  let bytes = records.reduce((sum, record) => sum + record.bytes, 0);
  const victims: YDocRecord[] = [];
  for (const record of records) {
    if (!evictable(record)) continue;
    if (count <= maxStoredDocs && bytes <= maxStoredBytes) break;
    victims.push(record);
    count--;
    bytes -= record.bytes;
  }

  if (victims.length > 0) {
    await db.transaction('rw', db.yDocs, db.yDocStates, db.yDocUpdates, async () => {
      for (const victim of victims) {
        // Another tab may have edited or opened it since the scan.
        const record = await db.yDocs.get(keyPath(victim));
        if (record && evictable(record) && record.lastOpenedAt === victim.lastOpenedAt) await deleteStored(db, victim);
      }
    });
  }
  await warnOnStoragePressure({ limitsReached: count > maxStoredDocs || bytes > maxStoredBytes });
}

export const listUnsavedYDocs = (db: LocalUserDatabase) => db.yDocs.filter((record) => record.unsynced === 1).toArray();

async function readUnsaved(db: LocalUserDatabase): Promise<UnsavedYDoc[]> {
  return db.transaction('r', db.yDocs, db.unsaveableYDocs, async () => {
    const stored = await listUnsavedYDocs(db);
    const parked = await db.unsaveableYDocs.toArray();
    return [
      ...stored.map(({ entityType, entityId, tenantId, organizationId }) => ({ entityType, entityId, tenantId, organizationId, parkReason: null })),
      ...parked.map(({ entityType, entityId, tenantId, organizationId, reason }) => ({
        entityType,
        entityId,
        tenantId,
        organizationId,
        parkReason: reason,
      })),
    ];
  });
}

/** A live query on the bound user's database, resubscribed when another user binds; `empty` while no user is bound. */
export function watchLocalUserDb<T>(query: (db: LocalUserDatabase) => Promise<T>, empty: T, onChange: (value: T) => void): () => void {
  let subscription: { unsubscribe: () => void } | null = null;
  const subscribe = () => {
    subscription?.unsubscribe();
    subscription = null;
    const db = getLocalUserDb();
    if (!db) return onChange(empty);
    subscription = liveQuery(() => query(db)).subscribe({
      next: onChange,
      error: (error) => console.error('[yjs-store] Live query failed', error),
    });
  };
  subscribe();
  // liveQuery tracks only the database it first resolved.
  const stopLocalUserChange = subscribeLocalUserChange(subscribe);
  return () => {
    subscription?.unsubscribe();
    stopLocalUserChange();
  };
}

export const watchUnsavedYDocs = (onChange: (docs: UnsavedYDoc[]) => void) => watchLocalUserDb(readUnsaved, [], onChange);
