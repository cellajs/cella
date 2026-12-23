// review:unreviewed

import type { YjsDocKey } from 'shared';
import * as Y from 'yjs';
import { ApiError, isUpdateRequired } from '~/lib/api';
import { pullYjsDiff, pushYjsDiff, type ServerEndReason } from '~/modules/common/yjs/query';
import type { StoreProof } from '~/modules/common/yjs/store-writer';
import type { ParkReason } from '~/query/local-user-db';

/** Max WebSocket sync wait before falling back to HTTP transport. */
export const wsSyncDeadlineMs = 5_000;
// Pull interval for remote edits while an editor is mounted and visible.
const httpPullMs = 10_000;
// Debounce and max-wait bounds for batching local edits into one HTTP push.
const httpPushDebounceMs = 500;
const httpPushMaxWaitMs = 2_000;
/**
 * Max unencoded push chunk size, keeping base64url payloads under the 1 MB API body limit.
 * @testSeam
 */
export const httpChunkBytes = 512 * 1024;
// Minimum interval between focus/visibility-triggered pulls.
const httpPullGapMs = 2_000;
// Exponential backoff bounds (rate limiter counts requests per minute).
const httpRetryMs = 1_000;
const httpRetryMaxMs = 60_000;

/** Connection callbacks and state accessors required by `HttpLink`. */
export interface HttpLinkPort {
  docRef: YjsDocKey;
  yDoc: Y.Doc;
  seedId: () => string | null;
  /** Records the initial seed id; returns false on a mismatched reseed. */
  adoptSeedId: (seedId: string) => boolean;
  unsaved: () => boolean;
  handshakeProof: () => StoreProof;
  /** Skipped if a rebuild already replaced the document. */
  prove: (proof: StoreProof) => void;
  applyRemote: (update: Uint8Array) => void;
  /** True while an editor holds the connection and periodic pulls should run. */
  watched: () => boolean;
  /** Invoked when transport state changes so the connection can re-check cleanliness. */
  onChange: () => void;
  /** Invoked on a terminal server response after leaving HTTP transport. */
  onEnd: (reason: ParkReason) => void;
}

// A 409 `seedId` is the server's current seed id, or null when no document exists yet.
type Failure = { type: 'end'; reason: ServerEndReason } | { type: 'conflict'; seedId: string | null } | { type: 'retry' };

function classify(error: unknown): Failure {
  if (!(error instanceof ApiError)) return { type: 'retry' };
  if (error.status === 403) return { type: 'end', reason: 'denied' };
  if (error.status === 404) return { type: 'end', reason: 'deleted' };
  // Release mismatch: wait for the page update.
  if (isUpdateRequired(error)) return { type: 'retry' };
  if (error.status === 400 || error.status === 413) return { type: 'end', reason: 'rejected' };
  if (error.status === 409) {
    const seedId = error.seedId;
    return { type: 'conflict', seedId: typeof seedId === 'string' ? seedId : null };
  }
  // 401, 429, and 5xx retry with backoff.
  return { type: 'retry' };
}

const retryDelay = (attempt: number) => Math.min(httpRetryMs * 2 ** attempt, httpRetryMaxMs);

// Groups updates into chunks up to `cap` bytes; larger updates wait for the 2 MB WebSocket limit.
function batchUpdates(updates: Uint8Array[], cap = httpChunkBytes): { batches: Uint8Array[]; oversize: number } {
  const batches: Uint8Array[] = [];
  let oversize = 0;
  let group: Uint8Array[] = [];
  let size = 0;
  const close = () => {
    if (group.length === 0) return;
    const merged = group.length === 1 ? group[0] : Y.mergeUpdates(group);
    // Send updates individually if merging expanded past `cap`.
    if (merged.length <= cap) batches.push(merged);
    else batches.push(...group);
    group = [];
    size = 0;
  };
  for (const update of updates) {
    if (update.length > cap) {
      oversize++;
      continue;
    }
    if (size + update.length > cap) close();
    group.push(update);
    size += update.length;
  }
  close();
  return { batches, oversize };
}

/**
 * HTTP fallback transport when the Yjs relay is unreachable.
 * Posts run serially and are never aborted so a 200 after `leave()` still proves its rows.
 */
export class HttpLink {
  private readonly port: HttpLinkPort;
  private readonly doc: Y.Doc;

  // Incremented on each enter/leave to ignore stale completions.
  private enterCount = 0;
  private active = false;
  private entering: Promise<boolean> | null = null;
  private entered = false;
  private pulling: { count: number; done: Promise<boolean> } | null = null;
  private lastPullAt = Number.NEGATIVE_INFINITY;
  private pullTimer: ReturnType<typeof setInterval> | undefined;
  private readonly backoffs = new Set<() => void>();

  // `held` when the handshake diff exceeds `httpChunkBytes`.
  private handshake: 'pending' | 'proven' | 'held' = 'pending';
  private serverVector: Uint8Array | undefined;

  private queued: Uint8Array[] = [];
  // True when a queued edit exceeds `httpChunkBytes` and must wait for WebSocket.
  private oversized = false;
  private posting = false;
  private inFlight = 0;
  private debounceTimer: ReturnType<typeof setTimeout> | undefined;
  private maxWaitTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(port: HttpLinkPort) {
    this.port = port;
    this.doc = port.yDoc;
  }

  /** True once the server holds every edit of the document. */
  get clean() {
    return this.handshake === 'proven' && !this.oversized && !this.posting && this.inFlight === 0 && this.queued.length === 0;
  }

  /** Resolves true once the initial pull succeeds, or false if left or ended first. */
  enter(): Promise<boolean> {
    if (this.active) return this.entering ?? Promise.resolve(true);
    this.active = true;
    const count = ++this.enterCount;
    this.handshake = 'pending';
    this.oversized = false;
    this.entering = (async () => {
      if (!(await this.pullUntilResponded(count))) return false;
      this.entered = true;
      this.pullTimer = setInterval(this.pullForEditor, httpPullMs);
      window.addEventListener('focus', this.handleFocus);
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
      void this.pump(count);
      return true;
    })();
    return this.entering;
  }

  /** Stops HTTP sync and drops queued edits (the next handshake carries them); in-flight posts settle. */
  leave() {
    this.active = false;
    this.enterCount++;
    this.entering = null;
    this.entered = false;
    this.handshake = 'pending';
    this.oversized = false;
    this.queued = [];
    this.clearPushTimers();
    clearInterval(this.pullTimer);
    this.pullTimer = undefined;
    window.removeEventListener('focus', this.handleFocus);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    for (const cancel of this.backoffs) cancel();
    this.backoffs.clear();
  }

  /** Queues a local update for the next debounced push or handshake batch. */
  queue(update: Uint8Array) {
    this.queued.push(update);
    if (this.active && this.handshake === 'proven') this.schedule(this.enterCount);
  }

  private isCurrent(count: number) {
    return this.active && count === this.enterCount;
  }

  // Waits out a backoff delay; returns false if `leave()` cancels it.
  private wait(ms: number, count: number) {
    return new Promise<boolean>((resolve) => {
      const cancel = () => {
        clearTimeout(timer);
        resolve(false);
      };
      const timer = setTimeout(() => {
        this.backoffs.delete(cancel);
        resolve(this.isCurrent(count));
      }, ms);
      this.backoffs.add(cancel);
    });
  }

  private finish(reason: ParkReason) {
    this.leave();
    this.port.onEnd(reason);
  }

  private async requestPull(count: number): Promise<boolean> {
    this.lastPullAt = Date.now();
    try {
      const answer = await pullYjsDiff(this.port.docRef, Y.encodeStateVector(this.doc));
      if (!this.isCurrent(count)) return false;
      if (!this.port.adoptSeedId(answer.seedId)) {
        this.finish('replaced');
        return false;
      }
      this.port.applyRemote(answer.update);
      this.serverVector = answer.stateVector;
      return true;
    } catch (error) {
      if (!this.isCurrent(count)) return false;
      const failure = classify(error);
      if (failure.type === 'end') this.finish(failure.reason);
      return false;
    }
  }

  // Deduplicates concurrent pulls within one `enter()` cycle.
  private pullOnce(count: number): Promise<boolean> {
    if (this.pulling?.count === count) return this.pulling.done;
    const current = { count, done: this.requestPull(count) };
    this.pulling = current;
    void current.done.then(() => {
      if (this.pulling === current) this.pulling = null;
    });
    return current.done;
  }

  // Retries pulls until the API responds or the link disconnects or ends.
  private async pullUntilResponded(count: number) {
    for (let attempt = 0; this.isCurrent(count); attempt++) {
      if (await this.pullOnce(count)) return this.isCurrent(count);
      if (!this.isCurrent(count) || !(await this.wait(retryDelay(attempt), count))) return false;
    }
    return false;
  }

  // Returns true on 200 (even after `leave()`), false on terminal failure or cancellation.
  private async post(update: Uint8Array, count: number): Promise<boolean> {
    const seedId = this.port.seedId();
    // Every post follows a pull that sets `seedId`.
    if (seedId === null) return false;
    this.inFlight++;
    try {
      let pulledForConflict = false;
      for (let attempt = 0; ; attempt++) {
        try {
          await pushYjsDiff(this.port.docRef, seedId, update);
          return true;
        } catch (error) {
          if (!this.isCurrent(count)) return false;
          const failure = classify(error);
          if (failure.type === 'end') {
            this.finish(failure.reason);
            return false;
          }
          if (failure.type === 'conflict' && failure.seedId !== null) {
            this.finish('replaced');
            return false;
          }
          // Missing server document: pull to seed it, then retry immediately.
          if (failure.type === 'conflict' && !pulledForConflict) {
            pulledForConflict = true;
            if (await this.pullUntilResponded(count)) continue;
            return false;
          }
          if (!(await this.wait(retryDelay(attempt), count))) return false;
        }
      }
    } finally {
      this.inFlight--;
    }
  }

  // Posts the missing diff; oversized diffs first push queued edits in smaller batches.
  private async runHandshake(count: number): Promise<boolean> {
    const backlog = this.queued;
    this.queued = [];
    if (!this.port.unsaved()) {
      this.handshake = 'proven';
      return true;
    }
    let proof = this.port.handshakeProof();
    let update = Y.encodeStateAsUpdate(this.doc, this.serverVector);
    if (update.length > httpChunkBytes) {
      for (const batch of batchUpdates(backlog).batches) {
        if (!(await this.post(batch, count)) || !this.isCurrent(count)) return false;
      }
      // Wait for any earlier pull before refreshing the state vector after batching.
      if (this.pulling) await this.pulling.done;
      if (!(await this.pullUntilResponded(count))) return false;
      proof = this.port.handshakeProof();
      update = Y.encodeStateAsUpdate(this.doc, this.serverVector);
      if (update.length > httpChunkBytes) {
        if (count === this.enterCount) this.handshake = 'held';
        return false;
      }
    }
    if (!(await this.post(update, count))) return false;
    this.port.prove(proof);
    if (count === this.enterCount) this.handshake = 'proven';
    return this.isCurrent(count);
  }

  // Runs handshake then drains queued batches serially.
  private async pump(count: number) {
    if (this.posting) return;
    this.posting = true;
    try {
      if (this.handshake === 'pending' && !(await this.runHandshake(count))) return;
      while (this.isCurrent(count) && this.handshake === 'proven' && this.queued.length > 0) {
        this.clearPushTimers();
        const { batches, oversize } = batchUpdates(this.queued);
        this.queued = [];
        if (oversize > 0) this.oversized = true;
        for (const batch of batches) {
          if (!(await this.post(batch, count))) return;
        }
      }
    } finally {
      this.posting = false;
      this.port.onChange();
      // Resume pumping if a newer `enter()` occurred while this pump was running.
      if (this.active && this.entered && this.enterCount !== count) void this.pump(this.enterCount);
    }
  }

  private clearPushTimers() {
    clearTimeout(this.debounceTimer);
    clearTimeout(this.maxWaitTimer);
    this.debounceTimer = undefined;
    this.maxWaitTimer = undefined;
  }

  private flush(count: number) {
    this.clearPushTimers();
    if (this.isCurrent(count)) void this.pump(count);
  }

  private schedule(count: number) {
    clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => this.flush(count), httpPushDebounceMs);
    this.maxWaitTimer ??= setTimeout(() => this.flush(count), httpPushMaxWaitMs);
  }

  // Only poll while an editor is actively observing in a visible tab.
  private readonly pullForEditor = () => {
    if (this.active && this.port.watched() && document.visibilityState === 'visible') void this.pullOnce(this.enterCount);
  };

  private readonly handleFocus = () => {
    if (Date.now() - this.lastPullAt >= httpPullGapMs) this.pullForEditor();
  };

  private readonly handleVisibilityChange = () => {
    if (document.visibilityState === 'visible') this.handleFocus();
  };
}
