import type { DehydratedState } from '@tanstack/react-query';
import { Dexie, type EntityTable } from 'dexie';
import type { ProductEntityType, YjsDocKey, YjsDocScope } from 'shared';
import { sharedNamePrefix } from '~/lib/embedded-context';
import type { AttachmentBlob, DownloadQueueEntry } from '~/modules/attachment/offline/attachments-db';

type DehydratedQuery = DehydratedState['queries'][number];

interface KvRecord {
  /** Store base name. */
  key: string;
  /** Serialized zustand state (createJSONStorage handles parse/stringify). */
  value: string;
}

/** One product query per row, for incremental diffing. */
export interface PersistedQueryRecord {
  /** `rq:<queryHash>`. */
  id: string;
  queryHash: string;
  queryKey: DehydratedQuery['queryKey'];
  state: DehydratedQuery['state'];
  dataUpdatedAt: number;
}

/** The cache's row bundles every non-product query; a tab's row holds its paused mutations. */
export interface PersistedMetaRecord {
  /** The cache's row: `rq`, with no mutations. A tab's row: `rq:mut:<tabSessionId>`, with no queries. */
  key: string;
  timestamp: number;
  /** The `appConfig.clientCacheVersion` of the release that wrote the cache; a string predates numbered versions. */
  clientCacheVersion?: number | string;
  /** Persisted global lens schema ordinal. Values behind the release trigger boot migration. */
  schemaVersion?: number;
  mutations?: DehydratedState['mutations'];
  bundledQueries: DehydratedQuery[];
}

export type YDocKey = Pick<YjsDocKey, 'entityType' | 'entityId'>;

/** Document metadata, kept apart from its state: eviction, the byte budget and the sign-out list read no state. */
export interface YDocRecord extends YjsDocScope {
  /** The generation the relay announced; a different generation means the server reseeded the document. */
  generation: string;
  /** The offline seed's base: a server document of another generation takes the seeded edits as blocks. */
  seed?: { description: string | null };
  /** 1 while a `local` row is left: an edit no server answer has proven saved. */
  unsynced: 0 | 1;
  /** Base plus update rows, for the byte budget. */
  bytes: number;
  /** The update rows' share of `bytes`; past a threshold, a trim folds them into the base. */
  updateBytes: number;
  updatedAt: number;
  lastOpenedAt: number;
}

/** A stored document's base: every update the last trim folded. */
interface YDocStateRecord extends YDocKey {
  state: Uint8Array;
}

/** An update appended after the base; a `local` row holds an edit no server answer has proven saved yet. */
export interface YDocUpdateRecord extends YDocKey {
  id: number;
  update: Uint8Array;
  local: 0 | 1;
}

/** Why edits can never be saved; `replaced` means the server reseeded the document. */
export type UnsaveableReason = 'deleted' | 'denied' | 'replaced' | 'refused';

/** Edits that can never be saved, kept until the user copies or discards them. */
export interface UnsaveableYDocRecord extends YjsDocScope {
  id?: number;
  generation: string;
  reason: UnsaveableReason;
  state: Uint8Array;
  at: number;
}

/** A user's database name; with an empty id, the prefix every per-user database of this app shares. */
const dbName = (userId: string) => `${sharedNamePrefix}:${userId}`;

let currentDb: LocalUserDatabase | null = null;
let localUserId: string | null = null;
/** Databases this tab bound: `indexedDB.databases()` omits a database whose first open is still under way. */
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

/** All tables share one `version(n)`: concurrent PRs that change it must serialize. */
export class LocalUserDatabase extends Dexie {
  kv!: Dexie.Table<KvRecord, string>;
  queries!: Dexie.Table<PersistedQueryRecord, string>;
  meta!: Dexie.Table<PersistedMetaRecord, string>;
  /** Attachment file blobs (uploads pending sync + cached downloads). */
  blobs!: Dexie.Table<AttachmentBlob, string>;
  downloadQueue!: Dexie.Table<DownloadQueueEntry, string>;
  /** Collaborative documents opened for editing. */
  yDocs!: Dexie.Table<YDocRecord, [ProductEntityType, string]>;
  yDocStates!: Dexie.Table<YDocStateRecord, [ProductEntityType, string]>;
  /** Append-only update log per stored document, one `add` per row so tabs never overwrite each other's rows. */
  yDocUpdates!: EntityTable<YDocUpdateRecord, 'id'>;
  /** Edits that can never be saved, kept until the user copies or discards them; never evicted. */
  unsaveableYDocs!: Dexie.Table<UnsaveableYDocRecord, number>;

  constructor(userId: string) {
    super(dbName(userId));
    // An older database upgrades in place: Dexie drops undeclared tables and indexes and keeps every other row.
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
      // No release selects a row stored as skipped: deleted, it is queued again by the list write that brings its file.
      .upgrade((tx) =>
        tx
          .table('downloadQueue')
          .filter((row) => row.status === 'skipped')
          .delete(),
      );

    // Another tab's hard sign-out deletes the database: unbinding it here keeps a late write from recreating it.
    // An upgrade keeps Dexie's default, which closes for another tab's upgrade and reopens on the next query.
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

/** Reads `keep` in the tick of the deletes: a database another tab signed in to while the listing ran is kept. */
export async function sweepLocalUserDbs(keep: () => (string | null)[]): Promise<void> {
  const listed = (await indexedDB.databases()).flatMap(({ name }) => (name?.startsWith(dbName('')) ? [name] : []));
  const kept = new Set(keep().flatMap((userId) => (userId ? [dbName(userId)] : [])));
  if (localUserId && !kept.has(dbName(localUserId))) closeLocalUserDb();
  const gone = [...new Set([...listed, ...boundNames])].filter((name) => !kept.has(name));
  await Promise.all(gone.map((name) => Dexie.delete(name)));
}
