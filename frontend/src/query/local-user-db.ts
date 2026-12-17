// review:unreviewed

import type { DehydratedState } from '@tanstack/react-query';
import { Dexie, type EntityTable, liveQuery } from 'dexie';
import type { ProductEntityType, YjsDocKey, YjsDocRef } from 'shared';
import { sharedNamePrefix } from '~/lib/embedded-context';
import type { AttachmentBlob, DownloadQueueEntry } from '~/modules/attachment/offline/attachments-db';
import type { SyncCheckpoint } from '~/query/sync/sync-store';
import type { DehydratedQuery } from '~/query/types';

interface KvEntry {
  /** Store base name. */
  key: string;
  /** Serialized zustand state (createJSONStorage handles parse/stringify). */
  value: string;
}

/** A persisted React Query query, one entry each for incremental diffing. */
export interface PersistedQueryEntry extends DehydratedQuery {
  /** `rq:<queryHash>`. */
  id: string;
  /** Names the rows it holds; absent for a query of no product. */
  contentHash?: string;
}

/** A React Query meta entry: the cache's version stamps, or one browser tab's paused mutations. */
export interface PersistedMetaEntry {
  /** `rq` for the cache's entry, which holds no mutations, or `rq:mut:<browserTabId>` for a browser tab's entry. */
  key: string;
  timestamp: number;
  /** The `appConfig.clientCacheVersion` of the release that wrote the cache; a string predates numbered versions. */
  clientCacheVersion?: number | string;
  mutations?: DehydratedState['mutations'];
  /** What the cached queries are complete to, as the last browser tab that wrote the cache held it. */
  sync?: SyncCheckpoint;
  /** By query hash, the rows of each query `sync` speaks for: another browser tab may have stored other rows since. */
  contentHashes?: Record<string, string>;
}

export type YDocKey = Pick<YjsDocKey, 'entityType' | 'entityId'>;

/** Document metadata, kept apart from its state: eviction, the byte budget and the sign-out list touch no state. */
export interface YDocEntry extends YjsDocRef {
  /** The seed id the relay announced; a different seed id means the server reseeded the document. */
  seedId: string;
  /** The offline seed's base: a server document of another seed id takes the seeded edits as blocks. */
  seed?: { description: string | null };
  /** 1 while a `local` entry is left: the document is unsaved, as the code calls it; the stored name stays. */
  unsynced: 0 | 1;
  /** Base plus update entries, for the byte budget. */
  bytes: number;
  /** The update entries' share of `bytes`; past a threshold, a trim folds them into the base. */
  updateBytes: number;
  updatedAt: number;
  lastOpenedAt: number;
}

/** A stored document's base: every update the last trim folded. */
interface YDocStateEntry extends YDocKey {
  state: Uint8Array;
}

/** An update appended after the base; a `local` entry holds an edit no server answer has proven saved yet. */
export interface YDocUpdateEntry extends YDocKey {
  id: number;
  update: Uint8Array;
  local: 0 | 1;
}

/** Why edits can never be saved; `replaced` means the server reseeded the document. */
export type ParkReason = 'deleted' | 'denied' | 'replaced' | 'refused';

/** Parked edits: they can never be saved, and stay until the user copies or discards them. */
export interface ParkedYDocEntry extends YjsDocRef {
  id?: number;
  reason: ParkReason;
  state: Uint8Array;
  at: number;
}

/** A user's database name; with an empty id, the prefix every per-user database of this app shares. */
const dbName = (userId: string) => `${sharedNamePrefix}:${userId}`;

let currentDb: LocalUserDatabase | null = null;
let localUserId: string | null = null;
/** Databases this browser tab bound: `indexedDB.databases()` omits a database whose first open is still under way. */
const boundNames = new Set<string>();

const localUserListeners = new Set<(userId: string | null) => void>();

/** Fires after the database is rebound or closed; a long-lived `liveQuery` must subscribe again here. */
export function subscribeLocalUserChange(listener: (userId: string | null) => void): () => void {
  localUserListeners.add(listener);
  return () => localUserListeners.delete(listener);
}

export function notifyLocalUserChange(userId: string | null): void {
  for (const listener of localUserListeners) listener(userId);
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
      error: (error) => console.error('[localUserDb] Live query failed', error),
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

/** All tables share one `version(n)`: concurrent PRs that change it must serialize. */
export class LocalUserDatabase extends Dexie {
  kv!: Dexie.Table<KvEntry, string>;
  queries!: Dexie.Table<PersistedQueryEntry, string>;
  meta!: Dexie.Table<PersistedMetaEntry, string>;
  /** Attachment file blobs (uploads pending sync + cached downloads). */
  blobs!: Dexie.Table<AttachmentBlob, string>;
  downloadQueue!: Dexie.Table<DownloadQueueEntry, string>;
  /** Collaborative documents opened for editing. */
  yDocs!: Dexie.Table<YDocEntry, [ProductEntityType, string]>;
  yDocStates!: Dexie.Table<YDocStateEntry, [ProductEntityType, string]>;
  /** Append-only update log per stored document, one `add` per entry so browser tabs never overwrite each other's entries. */
  yDocUpdates!: EntityTable<YDocUpdateEntry, 'id'>;
  /** Parked edits, never evicted; the stored table name stays. */
  unsaveableYDocs!: Dexie.Table<ParkedYDocEntry, number>;

  constructor(userId: string) {
    super(dbName(userId));
    // An older database upgrades in place: Dexie drops undeclared tables and indexes and keeps every other entry.
    this.version(3)
      .stores({
        kv: 'key',
        queries: 'id',
        meta: 'key',
        blobs: '&id, attachmentId, organizationId, uploadStatus, [organizationId+source], [organizationId+uploadStatus]',
        downloadQueue: '&id, organizationId, [organizationId+status]',
        yDocs: '[entityType+entityId], lastOpenedAt',
        yDocStates: '[entityType+entityId]',
        yDocUpdates: '++id, [entityType+entityId]',
        unsaveableYDocs: '++id, [entityType+entityId]',
      })
      // No release selects an entry stored as skipped: deleted, it is queued again by the list write that brings its file.
      .upgrade((tx) =>
        tx
          .table('downloadQueue')
          .filter((entry) => entry.status === 'skipped')
          .delete(),
      );
    // An entry of version 3 holds its seed id as `generation`.
    this.version(4).upgrade((tx) =>
      tx
        .table('yDocs')
        .toCollection()
        .modify((entry: Record<string, unknown>) => {
          entry.seedId = entry.generation;
          delete entry.generation;
        }),
    );

    // Another browser tab's hard sign-out deletes the database: unbinding it here keeps a late write from recreating it.
    // An upgrade keeps Dexie's default, which closes for another browser tab's upgrade and reopens on the next query.
    this.on('versionchange', (event) => {
      if (event.newVersion !== null) return;
      this.close();
      if (currentDb === this) closeLocalUserDb();
      return false;
    });
  }
}

/** The currently bound per-user DB, or `null` while signed out. */
export const getLocalUserDb = (): LocalUserDatabase | null => currentDb;

export function bindLocalUserDb(userId: string): LocalUserDatabase {
  if (currentDb && localUserId === userId) return currentDb;
  if (currentDb) closeLocalUserDb();
  currentDb = new LocalUserDatabase(userId);
  localUserId = userId;
  boundNames.add(currentDb.name);
  return currentDb;
}

/** The closed database's data stays on disk. */
export function closeLocalUserDb(): void {
  currentDb?.close();
  currentDb = null;
  localUserId = null;
}

/** Reads `keep` in the tick of the deletes: a database another browser tab signed in to while the listing ran is kept. */
export async function sweepLocalUserDbs(keep: () => (string | null)[]): Promise<void> {
  const listed = (await indexedDB.databases()).flatMap(({ name }) => (name?.startsWith(dbName('')) ? [name] : []));
  const kept = new Set(keep().flatMap((userId) => (userId ? [dbName(userId)] : [])));
  if (localUserId && !kept.has(dbName(localUserId))) closeLocalUserDb();
  const gone = [...new Set([...listed, ...boundNames])].filter((name) => !kept.has(name));
  await Promise.all(gone.map((name) => Dexie.delete(name)));
}
