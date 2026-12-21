// review:unreviewed

import type { YjsDocRef } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import type * as Y from 'yjs';
import { warnOnStoragePressure } from '~/modules/common/yjs/storage-warning';
import {
  deleteStored,
  keyPath,
  loadedYjs,
  loadYjs,
  noop,
  parkStored,
  relieveQuota,
  rowsOf,
  scheduleEviction,
  scheduleTrim,
  track,
  writers,
} from '~/modules/common/yjs/stored-docs';
import { postTabMessage, yDocKeyString } from '~/modules/common/yjs/tab-channel';
import { getLocalUserDb, type LocalUserDatabase, type ParkedYDocEntry, type ParkReason, type YDocEntry, type YDocKey } from '~/query/local-user-db';

// Compaction thresholds for folding update rows into the base snapshot.
const trimRows = 100;
const trimBytes = 256 * 1024;

/** Transaction origin for replayed stored updates so they are not re-persisted. */
export const storageOrigin = Symbol('yjs-store');

/** Stored update rows currently applied to a connection's document. */
export interface AppliedRows {
  /** Highest row id loaded from storage; 0 when nothing was loaded. */
  upTo: number;
  /** Row ids beyond `upTo` committed by this browser tab or received from peer tabs. */
  ids: Set<number>;
}

/** Server confirmation allowing stored local rows to be marked synced. */
export type StoreProof = { type: 'handshake'; applied: AppliedRows } | { type: 'clean' };

/** Persists collaborative document updates to IndexedDB; `local` rows remain unsynced until proven. */
export interface YDocWriter {
  /** Queues an update for the next task flush; broadcasts local rows to peer tabs after commit. */
  append: (update: Uint8Array, local: boolean, fromTab?: { rowId: number | null }) => void;
  /** Marks covered local rows synced (all `applied` rows on handshake, or own rows on clean). */
  prove: (proof: StoreProof) => Promise<void>;
  /** Moves unsaved state to `unsaveableYDocs` and stops writing. */
  park: (reason: ParkReason) => Promise<ParkedYDocEntry>;
  /** Deletes the stored document and stops writing. */
  drop: () => Promise<void>;
  /** True after persistent storage fails permanently (after eviction and one retry). */
  readonly failed: boolean;
  /** True while local edits are queued or committing to IndexedDB. */
  readonly pending: boolean;
}

interface YDocWriterOptions {
  /** Tracks committed row ids for handshake proofs. */
  applied?: AppliedRows;
  /** Invoked when `pending` or `failed` changes after construction. */
  onChange?: () => void;
  /** Offline seed metadata stored on the document entry. */
  seed?: YDocEntry['seed'];
  /** Writes the full document as a local row on first commit for pre-existing unsaved edits. */
  unsaved?: boolean;
}

// Handles Dexie-wrapped `QuotaExceededError`.
function isQuotaError(error: unknown): boolean {
  if (!isRecord(error)) return false;
  return error.name === 'QuotaExceededError' || (isRecord(error.inner) && error.inner.name === 'QuotaExceededError');
}

interface Batch {
  local: Uint8Array[];
  remote: Uint8Array[];
  /** Stamps `lastOpenedAt` and replaces any stored document from a different seed id. */
  isFirst: boolean;
  /** Encodes the entire document as a local row for edits made before storage started. */
  fullLocal: boolean;
}

const emptyBatch = (): Batch => ({ local: [], remote: [], isFirst: false, fullLocal: false });
const isEmptyBatch = (batch: Batch) => !batch.local.length && !batch.remote.length && !batch.isFirst && !batch.fullLocal;

interface Commit {
  ownRowId: number | null;
  /** Row id containing only this batch's local edits; null if merged with fuller state. */
  broadcastRowId: number | null;
  /** True when the base document row was newly created. */
  created: boolean;
  trimDue: boolean;
  /** True when another browser tab already replaced storage with a different seed id. */
  superseded: boolean;
}

class StoreWriter implements YDocWriter {
  failed = false;
  private batch: Batch = emptyBatch();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private writing = 0;
  private writingLocal = 0;
  private chain: Promise<void> = Promise.resolve();
  // Own committed local rows not yet cleared by a proof.
  private readonly ownRows = new Set<number>();
  private closed = false;
  // Removed from `writers` once in-flight writes finish.
  released = false;

  readonly key: YDocKey;
  private readonly docRef: YjsDocRef;
  private readonly db: LocalUserDatabase;
  private readonly doc: Y.Doc;
  private readonly seedId: string;
  private readonly options: YDocWriterOptions;

  constructor(docRef: YjsDocRef, db: LocalUserDatabase, doc: Y.Doc, seedId: string, options: YDocWriterOptions) {
    this.docRef = docRef;
    this.db = db;
    this.doc = doc;
    this.seedId = seedId;
    this.options = options;
    this.key = { entityType: docRef.entityType, entityId: docRef.entityId };
    writers.add(this);
    doc.once('destroy', () => this.release());
    this.batch.isFirst = true;
    this.batch.fullLocal = !!options.unsaved;
    this.schedule();
  }

  get pending() {
    return this.batch.local.length > 0 || this.batch.fullLocal || this.writingLocal > 0;
  }

  private get busy() {
    return this.timer !== undefined || this.writing > 0;
  }

  append(update: Uint8Array, local: boolean, fromTab?: { rowId: number | null }) {
    if (this.closed) return;
    // Skip edits already persisted by the sender tab; persist when sender storage failed (`rowId: null`).
    if (fromTab && fromTab.rowId !== null) return;
    if (this.failed) {
      if (local && !fromTab) this.broadcast(update, null);
      return;
    }
    const wasPending = this.pending;
    if (local && !fromTab) this.batch.local.push(update);
    else this.batch.remote.push(update);
    this.schedule();
    if (this.pending !== wasPending) this.options.onChange?.();
  }

  /** Commits any queued batch and resolves once all prior writes settle. */
  flush(): Promise<void> {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    const batch = this.batch;
    this.batch = emptyBatch();
    if (isEmptyBatch(batch)) return this.chain;
    const holdsLocal = batch.local.length > 0 || batch.fullLocal;
    this.writing++;
    if (holdsLocal) this.writingLocal++;
    return this.enqueue(() => this.write(batch))
      .catch((error) => console.warn('[yjs-store] Write failed', error))
      .finally(() => {
        this.writing--;
        if (holdsLocal) this.writingLocal--;
        this.options.onChange?.();
        if (this.released && !this.busy) writers.delete(this);
      });
  }

  prove(proof: StoreProof): Promise<void> {
    if (this.closed) return Promise.resolve();
    // Snapshot covered rows now so later commits stay local until the next proof.
    const own = proof.type === 'clean' ? [...this.ownRows] : null;
    if (own && own.length === 0) return Promise.resolve();
    const covers = (id: number) => (own ? own.includes(id) : proof.type === 'handshake' && (id <= proof.applied.upTo || proof.applied.ids.has(id)));
    return this.enqueueTask(async () => {
      if (this.closed) return;
      await this.db
        .transaction('rw', this.db.yDocs, this.db.yDocUpdates, async () => {
          const entry = await this.db.yDocs.get(keyPath(this.key));
          // Ignore proofs for a different seed id.
          if (!entry || entry.seedId !== this.seedId) return;
          await rowsOf(this.db, this.key)
            .filter((row) => row.local === 1 && covers(row.id))
            .modify({ local: 0 });
          const left = await rowsOf(this.db, this.key)
            .filter((row) => row.local === 1)
            .count();
          await this.db.yDocs.put({ ...entry, unsynced: left > 0 ? 1 : 0 });
        })
        // Leaving rows marked local on error is safe; a later proof clears them.
        .catch((error) => console.warn('[yjs-store] Proof not stored', error));
      for (const id of this.ownRows) if (covers(id)) this.ownRows.delete(id);
    });
  }

  park(reason: ParkReason): Promise<ParkedYDocEntry> {
    this.close();
    // Encode synchronously before the caller destroys `this.doc`.
    const state = loadedYjs()?.encodeStateAsUpdate(this.doc);
    return this.enqueueTask(async () => {
      const Yjs = await loadYjs();
      const extra = state ?? Yjs.encodeStateAsUpdate(this.doc);
      return this.db.transaction('rw', [this.db.yDocs, this.db.yDocStates, this.db.yDocUpdates, this.db.unsaveableYDocs], async () => {
        const entry = await this.db.yDocs.get(keyPath(this.key));
        if (entry?.seedId === this.seedId) return parkStored(Yjs, this.db, entry, reason, [extra]);
        const parked = { ...this.docRef, reason, state: extra, at: Date.now() };
        return { ...parked, id: await this.db.unsaveableYDocs.add(parked) };
      });
    });
  }

  drop(): Promise<void> {
    this.close();
    return this.enqueueTask(async () => {
      await this.db.transaction('rw', this.db.yDocs, this.db.yDocStates, this.db.yDocUpdates, async () => {
        const entry = await this.db.yDocs.get(keyPath(this.key));
        if (entry?.seedId === this.seedId) await deleteStored(this.db, this.key);
      });
    });
  }

  private release() {
    this.released = true;
    void this.flush();
    if (!this.busy) writers.delete(this);
  }

  private close() {
    this.closed = true;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.batch = emptyBatch();
    this.released = true;
    if (!this.busy) writers.delete(this);
  }

  // Serializes operations per writer; `chain` swallows rejections so subsequent tasks run.
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.chain.then(task);
    this.chain = run.then(noop, noop);
    return run;
  }

  // Enqueues and registers the task for `flushYjsStore`.
  private enqueueTask<T>(task: () => Promise<T>): Promise<T> {
    return track(this.enqueue(task));
  }

  private schedule() {
    if (this.timer !== undefined) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.flush();
    }, 0);
  }

  private broadcast(update: Uint8Array, rowId: number | null) {
    postTabMessage({ type: 'update', key: yDocKeyString(this.key), seedId: this.seedId, update, rowId });
  }

  private async write(batch: Batch) {
    if (this.closed) return;
    const Yjs = await loadYjs();
    const local = batch.local.length ? Yjs.mergeUpdates(batch.local) : null;
    const remote = batch.remote.length ? Yjs.mergeUpdates(batch.remote) : null;

    let commit: Commit | null = null;
    for (let attempt = 0; attempt < 2 && !commit; attempt++) {
      try {
        commit = await this.commit(Yjs, { batch, local, remote, unproven: this.ownRows.size > 0 });
      } catch (error) {
        // Stop if the database was closed or replaced by sign-out.
        if (getLocalUserDb() !== this.db) {
          this.closed = true;
          return;
        }
        if (attempt > 0) {
          this.fail(error);
          break;
        }
        // Retry once after relieving quota or letting Dexie reopen after a version upgrade.
        if (isQuotaError(error)) await relieveQuota(this.key);
      }
    }
    if (commit?.superseded) this.fail(new Error('the stored document is another seed id'));
    if (this.closed) return;

    // A full rewrite replaces all prior local row ids.
    if (commit?.created) this.ownRows.clear();
    if (commit?.ownRowId) {
      this.ownRows.add(commit.ownRowId);
      this.options.applied?.ids.add(commit.ownRowId);
    }
    if (local) this.broadcast(local, commit?.superseded ? null : (commit?.broadcastRowId ?? null));
    if (commit?.trimDue) scheduleTrim(this.key);
    if (commit?.created) scheduleEviction();
  }

  // Writes update rows (or a full snapshot if absent) and updates metadata in one rw transaction.
  private commit(
    Yjs: typeof Y,
    { batch, local, remote, unproven }: { batch: Batch; local: Uint8Array | null; remote: Uint8Array | null; unproven: boolean },
  ): Promise<Commit> {
    const { db, key, docRef, doc, seedId } = this;
    return db.transaction('rw', [db.yDocs, db.yDocStates, db.yDocUpdates, db.unsaveableYDocs], async () => {
      const now = Date.now();
      const result: Commit = { ownRowId: null, broadcastRowId: null, created: false, trimDue: false, superseded: false };
      let entry = await db.yDocs.get(keyPath(key));

      if (entry && entry.seedId !== seedId) {
        if (!batch.isFirst) return { ...result, superseded: true };
        // Park unsynced edits from the old seed history before writing the reseeded document.
        if (entry.unsynced) await parkStored(Yjs, db, entry, 'replaced', []);
        else await deleteStored(db, key);
        entry = undefined;
      }

      const addRow = (update: Uint8Array, isLocal: boolean) => db.yDocUpdates.add({ ...key, update, local: isLocal ? 1 : 0 });

      if (!entry) {
        // Rewrite full state; `unproven` preserves edits whose earlier rows were deleted.
        const state = Yjs.encodeStateAsUpdate(doc);
        await db.yDocStates.put({ ...key, state });
        const unsaved = batch.fullLocal || local !== null || unproven;
        if (unsaved) result.ownRowId = await addRow(state, true);
        const updateBytes = unsaved ? state.byteLength : 0;
        await db.yDocs.put({
          ...docRef,
          ...(this.options.seed && { seed: this.options.seed }),
          seedId,
          unsynced: unsaved ? 1 : 0,
          bytes: state.byteLength + updateBytes,
          updateBytes,
          updatedAt: now,
          lastOpenedAt: now,
        });
        return { ...result, created: true };
      }

      let added = 0;
      if (remote) {
        await addRow(remote, false);
        added += remote.byteLength;
      }
      if (batch.fullLocal) {
        // Capture edits made before storage started alongside this batch.
        const state = Yjs.encodeStateAsUpdate(doc);
        result.ownRowId = await addRow(state, true);
        added += state.byteLength;
      } else if (local) {
        result.ownRowId = await addRow(local, true);
        result.broadcastRowId = result.ownRowId;
        added += local.byteLength;
      }
      const next: YDocEntry = {
        ...entry,
        bytes: entry.bytes + added,
        updateBytes: entry.updateBytes + added,
        unsynced: result.ownRowId !== null ? 1 : entry.unsynced,
        updatedAt: now,
        lastOpenedAt: batch.isFirst ? now : entry.lastOpenedAt,
      };
      await db.yDocs.put(next);
      const rows = await rowsOf(db, key).count();
      return { ...result, trim: rows > trimRows || next.updateBytes > trimBytes };
    });
  }

  private fail(error: unknown) {
    console.warn('[yjs-store] Storing failed; edits stay in memory and still sync online', error);
    this.failed = true;
    this.options.onChange?.();
    if (isQuotaError(error)) void warnOnStoragePressure({ limitsReached: true });
  }
}

/** Starts persisting `doc` under `seedId` in the user's IndexedDB; returns null if no database is open. */
export function createYDocWriter(docRef: YjsDocRef, doc: Y.Doc, seedId: string, options: YDocWriterOptions = {}): YDocWriter | null {
  const db = getLocalUserDb();
  if (!db) return null;
  void loadYjs();
  const { entityType, entityId, tenantId, organizationId } = docRef;
  return new StoreWriter({ entityType, entityId, tenantId, organizationId }, db, doc, seedId, options);
}
