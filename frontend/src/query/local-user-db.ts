// review:unreviewed

import type { DehydratedState } from '@tanstack/react-query';
import { Dexie, type EntityTable, liveQuery } from 'dexie';
import type { ProductEntityType, YjsDocKey } from 'shared';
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

/** Persisted React Query entry stored individually for incremental diffing. */
export interface PersistedQueryEntry extends DehydratedQuery {
  /** `rq:<queryHash>`. */
  id: string;
  /** Content hash of stored product rows; absent for non-product queries. */
  contentHash?: string;
}

/** React Query metadata entry: cache version/sync checkpoint (`rq`) or a browser tab's paused mutations (`rq:mut:<tabId>`). */
export interface PersistedMetaEntry {
  key: string;
  timestamp: number;
  /** `appConfig.clientCacheVersion` of the writer; legacy string values predate numeric versioning. */
  clientCacheVersion?: number | string;
  mutations?: DehydratedState['mutations'];
  /** Sync checkpoint matching the last written cache snapshot. */
  sync?: SyncCheckpoint;
  /** Content hashes by query hash that `sync` tracks, detecting out-of-band updates from other browser tabs. */
  contentHashes?: Record<string, string>;
}

export type YDocKey = Pick<YjsDocKey, 'entityType' | 'entityId'>;

/** Document metadata stored separately from binary state for fast eviction and sign-out scans. */
export interface YDocEntry extends YjsDocKey {
  /** Seed id announced by the relay; a mismatch indicates a server reseed. */
  seedId: string;
  /** Offline seed base description for rebasing edits after a reseed. */
  seed?: { description: string | null };
  /** 1 while any `local` update row remains (kept as `unsynced` in storage). */
  unsynced: 0 | 1;
  /** Total stored bytes (base + updates) for eviction budgeting. */
  bytes: number;
  /** Update log bytes; triggers compaction into `yDocStates` above threshold. */
  updateBytes: number;
  updatedAt: number;
  lastOpenedAt: number;
}

interface YDocStateEntry extends YDocKey {
  state: Uint8Array;
}

/** Update row appended after the base snapshot; `local: 1` means not yet confirmed saved by the server. */
export interface YDocUpdateEntry extends YDocKey {
  id: number;
  update: Uint8Array;
  local: 0 | 1;
}

/** Why edits can never be saved; `replaced` means the server reseeded the document. */
export type ParkReason = 'deleted' | 'denied' | 'replaced' | 'rejected';

/** Parked edits: they can never be saved, and stay until the user copies or discards them. */
export interface ParkedYDocEntry extends YjsDocKey {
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
  /** Append-only update log per stored document so browser tabs never overwrite each other's rows. */
  yDocUpdates!: EntityTable<YDocUpdateEntry, 'id'>;
  /** Parked edits, never evicted (table name kept for storage compatibility). */
  unsaveableYDocs!: Dexie.Table<ParkedYDocEntry, number>;

  constructor(userId: string) {
    super(dbName(userId));
    // Upgrades drop undeclared tables/indexes while preserving remaining data.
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
      // Remove legacy `skipped` rows so list writes can re-queue them.
      .upgrade((tx) =>
        tx
          .table('downloadQueue')
          .filter((entry) => entry.status === 'skipped')
          .delete(),
      );
    // Rename v3 `generation` field to `seedId`.
    this.version(4).upgrade((tx) =>
      tx
        .table('yDocs')
        .toCollection()
        .modify((entry: Record<string, unknown>) => {
          entry.seedId = entry.generation;
          delete entry.generation;
        }),
    );
    // Version 4 stored the fourth park reason under another word: a reason outside the other three is that one.
    this.version(5).upgrade((tx) =>
      tx
        .table('unsaveableYDocs')
        .toCollection()
        .modify((entry: Record<string, unknown>) => {
          if (entry.reason !== 'deleted' && entry.reason !== 'denied' && entry.reason !== 'replaced') entry.reason = 'rejected';
        }),
    );

    // Unbind on cross-tab database deletion (hard sign-out) to prevent late writes recreating it; keep Dexie default on version upgrades.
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
