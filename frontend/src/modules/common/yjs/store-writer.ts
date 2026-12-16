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
import { getLocalUserDb, type LocalUserDatabase, type ParkedYDocRecord, type ParkReason, type YDocKey, type YDocRecord } from '~/query/local-user-db';

/** A document's update rows are trimmed into its base past this many rows, or past `trimBytes`. */
const trimRows = 100;
const trimBytes = 256 * 1024;

/** Origin of applied stored state: not a local edit, and not stored again. */
export const storageOrigin = Symbol('yjs-store');

/** The update rows a connection's document holds. */
export interface AppliedRows {
  /** The newest row id the load read; 0 when nothing was loaded. */
  upTo: number;
  /** Rows past `upTo` the document holds: this tab's own, and those other tabs sent. */
  ids: Set<number>;
}

/** The proof that the server holds a document's local rows: a saved handshake, or a connection that turned clean. */
export type StoreProof = { type: 'handshake'; applied: AppliedRows } | { type: 'clean' };

/** Stores an edited document on the device. A `local` row holds an edit not proven saved; only a proof clears it. */
export interface YDocWriter {
  /** Queues an applied update; flushed per task. `local` rows are broadcast to other tabs after the commit. */
  append: (update: Uint8Array, local: boolean, fromTab?: { rowId: number | null }) => void;
  /** Clears local rows: every row in `applied` (handshake), or this tab's own (clean). */
  prove: (proof: StoreProof) => Promise<void>;
  /** Moves the document to `unsaveableYDocs` and stops writing. A rejection leaves the edits only in the document. */
  park: (reason: ParkReason) => Promise<ParkedYDocRecord>;
  /** Deletes the stored document, and writes nothing more. */
  drop: () => Promise<void>;
  /** True once storing failed for good (the quota, after eviction and one retry); edits still sync online. */
  readonly failed: boolean;
  /** True while local edits wait for their commit: until then they live only in the document. */
  readonly pending: boolean;
}

interface YDocWriterOptions {
  /** The connection's rows; the writer adds each own row once committed. */
  applied?: AppliedRows;
  /** Runs when `pending` or `failed` changed, never while the writer is built. */
  onChange?: () => void;
  /** The text of the offline seed the document started from, stored with its record. */
  seed?: YDocRecord['seed'];
  /** The document holds edits no row has: the first write stores the whole document as a local row. */
  unsaved?: boolean;
}

/** True for the browser's quota error, which Dexie may wrap. */
function isQuotaError(error: unknown): boolean {
  if (!isRecord(error)) return false;
  return error.name === 'QuotaExceededError' || (isRecord(error.inner) && error.inner.name === 'QuotaExceededError');
}

interface Batch {
  /** Local edits, merged into one `local` row and broadcast. */
  local: Uint8Array[];
  /** Updates from the relay, the HTTP routes, or a tab whose own write failed: one row, not local. */
  remote: Uint8Array[];
  /** The writer's first batch: stamps `lastOpenedAt` and replaces a stored document of another generation. */
  isFirst: boolean;
  /** The document holds unsaved edits no row has: a local row of its whole state. */
  fullLocal: boolean;
}

const emptyBatch = (): Batch => ({ local: [], remote: [], isFirst: false, fullLocal: false });
const isEmptyBatch = (batch: Batch) => !batch.local.length && !batch.remote.length && !batch.isFirst && !batch.fullLocal;

interface Commit {
  ownRowId: number | null;
  /** The row that holds exactly the batch's local edits; null when the local row holds more. */
  broadcastRowId: number | null;
  /** The document was written whole: first stored, or rewritten after an eviction. */
  created: boolean;
  /** The document's update rows passed a trim threshold. */
  trimDue: boolean;
  /** The stored document is another generation's: this writer's document was replaced. */
  superseded: boolean;
}

class StoreWriter implements YDocWriter {
  failed = false;
  private batch: Batch = emptyBatch();
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Batches being written, and those of them holding local edits. */
  private writing = 0;
  private writingLocal = 0;
  private chain: Promise<void> = Promise.resolve();
  /** Own `local` rows committed and not yet cleared by a proof. */
  private readonly ownRows = new Set<number>();
  /** Parked or dropped: nothing more is written. */
  private closed = false;
  /** Set on destroy, park or drop: the writer leaves `writers` once its writes finish. */
  released = false;

  readonly key: YDocKey;
  private readonly docRef: YjsDocRef;
  private readonly db: LocalUserDatabase;
  private readonly doc: Y.Doc;
  /** The history the stored rows belong to. */
  private readonly generation: string;
  private readonly options: YDocWriterOptions;

  constructor(docRef: YjsDocRef, db: LocalUserDatabase, doc: Y.Doc, generation: string, options: YDocWriterOptions) {
    this.docRef = docRef;
    this.db = db;
    this.doc = doc;
    this.generation = generation;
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
    // Another tab already stored this edit; an edit whose write failed there (null `rowId`) is stored here.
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

  /** Writes what is queued now; resolves once every write so far committed. */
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
    // What the proof covers is fixed now: rows committed later stay local until the next proof.
    const own = proof.type === 'clean' ? [...this.ownRows] : null;
    if (own && own.length === 0) return Promise.resolve();
    const covers = (id: number) => (own ? own.includes(id) : proof.type === 'handshake' && (id <= proof.applied.upTo || proof.applied.ids.has(id)));
    return this.enqueueTask(async () => {
      if (this.closed) return;
      await this.db
        .transaction('rw', this.db.yDocs, this.db.yDocUpdates, async () => {
          const record = await this.db.yDocs.get(keyPath(this.key));
          // Another generation's rows are another history, which this proof says nothing about.
          if (!record || record.generation !== this.generation) return;
          await rowsOf(this.db, this.key)
            .filter((row) => row.local === 1 && covers(row.id))
            .modify({ local: 0 });
          const left = await rowsOf(this.db, this.key)
            .filter((row) => row.local === 1)
            .count();
          await this.db.yDocs.put({ ...record, unsynced: left > 0 ? 1 : 0 });
        })
        // A proof that failed leaves rows local, which is the safe direction: the next proof clears them.
        .catch((error) => console.warn('[yjs-store] Proof not stored', error));
      for (const id of this.ownRows) if (covers(id)) this.ownRows.delete(id);
    });
  }

  park(reason: ParkReason): Promise<ParkedYDocRecord> {
    this.close();
    // Encoded before returning: the caller destroys the document next. The writer's first write loaded Yjs.
    const state = loadedYjs()?.encodeStateAsUpdate(this.doc);
    return this.enqueueTask(async () => {
      const Yjs = await loadYjs();
      const extra = state ?? Yjs.encodeStateAsUpdate(this.doc);
      return this.db.transaction('rw', [this.db.yDocs, this.db.yDocStates, this.db.yDocUpdates, this.db.unsaveableYDocs], async () => {
        const record = await this.db.yDocs.get(keyPath(this.key));
        if (record?.generation === this.generation) return parkStored(Yjs, this.db, record, reason, [extra]);
        const parked = { ...this.docRef, reason, state: extra, at: Date.now() };
        return { ...parked, id: await this.db.unsaveableYDocs.add(parked) };
      });
    });
  }

  drop(): Promise<void> {
    this.close();
    return this.enqueueTask(async () => {
      await this.db.transaction('rw', this.db.yDocs, this.db.yDocStates, this.db.yDocUpdates, async () => {
        const record = await this.db.yDocs.get(keyPath(this.key));
        if (record?.generation === this.generation) await deleteStored(this.db, this.key);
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

  /** Runs `task` after every earlier write and proof of this writer; the chain itself never rejects. */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.chain.then(task);
    this.chain = run.then(noop, noop);
    return run;
  }

  /** Like `enqueue`, for a proof, park or drop: `flushYjsStore` waits for these too. */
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
    postTabMessage({ type: 'update', key: yDocKeyString(this.key), generation: this.generation, update, rowId });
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
        // Signed out, or deleted in another tab: the database is gone, and the write with it.
        if (getLocalUserDb() !== this.db) {
          this.closed = true;
          return;
        }
        if (attempt > 0) {
          this.fail(error);
          break;
        }
        // The one retry follows eviction and a trim on a quota error, and reopens a database another tab upgraded.
        if (isQuotaError(error)) await relieveQuota(this.key);
      }
    }
    if (commit?.superseded) this.fail(new Error('the stored document is another generation'));
    if (this.closed) return;

    // A document written whole holds no row this writer wrote before.
    if (commit?.created) this.ownRows.clear();
    if (commit?.ownRowId) {
      this.ownRows.add(commit.ownRowId);
      this.options.applied?.ids.add(commit.ownRowId);
    }
    if (local) this.broadcast(local, commit?.superseded ? null : (commit?.broadcastRowId ?? null));
    if (commit?.trimDue) scheduleTrim(this.key);
    if (commit?.created) scheduleEviction();
  }

  /** One `rw` transaction: the batch's rows, or the whole document when nothing is stored, and the metadata. */
  private commit(
    Yjs: typeof Y,
    { batch, local, remote, unproven }: { batch: Batch; local: Uint8Array | null; remote: Uint8Array | null; unproven: boolean },
  ): Promise<Commit> {
    const { db, key, docRef, doc, generation } = this;
    return db.transaction('rw', [db.yDocs, db.yDocStates, db.yDocUpdates, db.unsaveableYDocs], async () => {
      const now = Date.now();
      const result: Commit = { ownRowId: null, broadcastRowId: null, created: false, trimDue: false, superseded: false };
      let record = await db.yDocs.get(keyPath(key));

      if (record && record.generation !== generation) {
        // A later batch finds a document another tab replaced: this writer's document is stale.
        if (!batch.isFirst) return { ...result, superseded: true };
        // Starting on a reseed: the stored document is another history, whose unsaved edits are parked.
        if (record.unsynced) await parkStored(Yjs, db, record, 'replaced', []);
        else await deleteStored(db, key);
        record = undefined;
      }

      const addRow = (update: Uint8Array, isLocal: boolean) => db.yDocUpdates.add({ ...key, update, local: isLocal ? 1 : 0 });

      if (!record) {
        // Unproven own rows of a document deleted under this tab are gone, but `doc` still holds their edits.
        const state = Yjs.encodeStateAsUpdate(doc);
        await db.yDocStates.put({ ...key, state });
        const unsaved = batch.fullLocal || local !== null || unproven;
        if (unsaved) result.ownRowId = await addRow(state, true);
        const updateBytes = unsaved ? state.byteLength : 0;
        await db.yDocs.put({
          ...docRef,
          ...(this.options.seed && { seed: this.options.seed }),
          generation,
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
        // Edits made before storing started are in no row: the whole document covers them, and the batch's own.
        const state = Yjs.encodeStateAsUpdate(doc);
        result.ownRowId = await addRow(state, true);
        added += state.byteLength;
      } else if (local) {
        result.ownRowId = await addRow(local, true);
        result.broadcastRowId = result.ownRowId;
        added += local.byteLength;
      }
      const next: YDocRecord = {
        ...record,
        bytes: record.bytes + added,
        updateBytes: record.updateBytes + added,
        unsynced: result.ownRowId !== null ? 1 : record.unsynced,
        updatedAt: now,
        lastOpenedAt: batch.isFirst ? now : record.lastOpenedAt,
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

/** Starts storing `doc` of history `generation` on the bound user's database; null while no database is bound. */
export function createYDocWriter(docRef: YjsDocRef, doc: Y.Doc, generation: string, options: YDocWriterOptions = {}): YDocWriter | null {
  const db = getLocalUserDb();
  if (!db) return null;
  void loadYjs();
  const { entityType, entityId, tenantId, organizationId } = docRef;
  return new StoreWriter({ entityType, entityId, tenantId, organizationId }, db, doc, generation, options);
}
