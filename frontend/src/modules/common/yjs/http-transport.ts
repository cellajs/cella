// review:unreviewed

import type { YjsDocRef } from 'shared';
import * as Y from 'yjs';
import { ApiError, isUpdateRequired } from '~/lib/api';
import { type FinalAnswer, pullYjsDiff, pushYjsDiff } from '~/modules/common/yjs/query';
import type { StoreProof } from '~/modules/common/yjs/store-writer';
import type { ParkReason } from '~/query/local-user-db';

/** How long the socket may take to sync after starting before HTTP takes over, while the API answers. */
export const wsSyncDeadlineMs = 5_000;
/** Pull interval for peers' edits while an editor holds the connection and the tab is visible. */
const httpPullMs = 10_000;
/** Local edits wait this long for more before one post carries them all, and never longer than `httpPushMaxWaitMs`. */
const httpPushDebounceMs = 500;
const httpPushMaxWaitMs = 2_000;
/**
 * Matches the push route's limit: under the API's 1 MB body limit once base64url-encoded.
 * @testSeam
 */
export const httpChunkBytes = 512 * 1024;
/** Focus, or the tab turning visible, pulls at most this often. */
const httpPullGapMs = 2_000;
/** A failed request retries after 1 s, doubling up to 60 s: the routes' limiter counts a caller per minute. */
const httpRetryMs = 1_000;
const httpRetryMaxMs = 60_000;

/** What the link reads of a connection and reports to it; the connection builds one per document. */
export interface HttpLinkPort {
  docRef: YjsDocRef;
  yDoc: Y.Doc;
  generation: () => string | null;
  /** The first announcement sets the generation; false: another generation, a reseed. */
  adoptGeneration: (generation: string) => boolean;
  unsaved: () => boolean;
  /** Every stored row the document holds now. */
  handshakeProof: () => StoreProof;
  /** Skipped once a rebuild replaced the document. */
  prove: (proof: StoreProof) => void;
  applyRemote: (update: Uint8Array) => void;
  /** An editor holds the connection: pulls run. */
  watched: () => boolean;
  /** The ledger changed: the connection checks whether the server now holds every edit. */
  onChange: () => void;
  /** Runs on the routes' final answer, after the link left. */
  onEnd: (reason: ParkReason) => void;
}

/** A 409's `generation` is the server's current generation, or null when the server holds no document. */
type Failure = { type: 'end'; reason: FinalAnswer } | { type: 'conflict'; generation: string | null } | { type: 'retry' };

function classify(error: unknown): Failure {
  // A network failure, or an answer that failed validation.
  if (!(error instanceof ApiError)) return { type: 'retry' };
  if (error.status === 403) return { type: 'end', reason: 'denied' };
  if (error.status === 404) return { type: 'end', reason: 'deleted' };
  // The API of another release cannot read this request: the edits wait for the page's update.
  if (isUpdateRequired(error)) return { type: 'retry' };
  if (error.status === 400 || error.status === 413) return { type: 'end', reason: 'refused' };
  if (error.status === 409) {
    const generation = error.generation;
    return { type: 'conflict', generation: typeof generation === 'string' ? generation : null };
  }
  // 401, 429 and 5xx.
  return { type: 'retry' };
}

const retryDelay = (attempt: number) => Math.min(httpRetryMs * 2 ** attempt, httpRetryMaxMs);

/** Merges updates in order into posts of up to `cap` bytes; a bigger update waits for the socket, which takes 2 MB. */
function batchUpdates(updates: Uint8Array[], cap = httpChunkBytes): { batches: Uint8Array[]; oversize: number } {
  const batches: Uint8Array[] = [];
  let oversize = 0;
  let group: Uint8Array[] = [];
  let size = 0;
  const close = () => {
    if (group.length === 0) return;
    const merged = group.length === 1 ? group[0] : Y.mergeUpdates(group);
    // A merge that grew past the cap sends the group unmerged: each update fits.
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
 * A connection's HTTP transport while the relay is out of reach: pulls peers' edits and posts its own.
 * Ledger: a post's 200 is its update's `Saved`; the handshake's 200 proves the server holds the document as encoded.
 * Posts go one at a time and are never aborted: a 200 after the link left still proves the rows it covered.
 */
export class HttpLink {
  private readonly port: HttpLinkPort;
  private readonly doc: Y.Doc;

  // Session: bumped by each enter and leave; a request of an earlier session settles, but changes nothing past its proof.
  private currentSession = 0;
  private active = false;
  private entering: Promise<boolean> | null = null;
  /** True once the current session's entering pull answered: its handshake may be encoded. */
  private entered = false;
  private pulling: { session: number; done: Promise<boolean> } | null = null;
  private lastPullAt = Number.NEGATIVE_INFINITY;
  private pullTimer: ReturnType<typeof setInterval> | undefined;
  /** Backoffs being waited out, which a leave ends at once. */
  private readonly backoffs = new Set<() => void>();

  // Handshake: `held` when the document is too large to post.
  private handshake: 'pending' | 'proven' | 'held' = 'pending';
  /** The server's state vector as the last pull answered it. */
  private serverVector: Uint8Array | undefined;

  // Outbox
  private queued: Uint8Array[] = [];
  /** True when a queued edit is too large to post and waits for the socket. */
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

  /** Resolves true once a pull answered, false only when the link left first or a final answer ended it. */
  enter(): Promise<boolean> {
    if (this.active) return this.entering ?? Promise.resolve(true);
    this.active = true;
    const session = ++this.currentSession;
    this.handshake = 'pending';
    this.oversized = false;
    this.entering = (async () => {
      if (!(await this.pullUntilAnswered(session))) return false;
      this.entered = true;
      this.pullTimer = setInterval(this.pullForEditor, httpPullMs);
      window.addEventListener('focus', this.handleFocus);
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
      void this.pump(session);
      return true;
    })();
    return this.entering;
  }

  /** Drops queued edits, which the next handshake on either transport carries. A post in flight still settles. */
  leave() {
    this.active = false;
    this.currentSession++;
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

  /** Queues a local edit for the next post, or for the next handshake's batches while the link is out. */
  queue(update: Uint8Array) {
    this.queued.push(update);
    if (this.active && this.handshake === 'proven') this.schedule(this.currentSession);
  }

  private isCurrent(session: number) {
    return this.active && session === this.currentSession;
  }

  /** Waits out a backoff; false when the link left meanwhile. */
  private wait(ms: number, session: number) {
    return new Promise<boolean>((resolve) => {
      const cancel = () => {
        clearTimeout(timer);
        resolve(false);
      };
      const timer = setTimeout(() => {
        this.backoffs.delete(cancel);
        resolve(this.isCurrent(session));
      }, ms);
      this.backoffs.add(cancel);
    });
  }

  private finish(reason: ParkReason) {
    this.leave();
    this.port.onEnd(reason);
  }

  private async requestPull(session: number): Promise<boolean> {
    this.lastPullAt = Date.now();
    try {
      const answer = await pullYjsDiff(this.port.docRef, Y.encodeStateVector(this.doc));
      if (!this.isCurrent(session)) return false;
      if (!this.port.adoptGeneration(answer.generation)) {
        this.finish('replaced');
        return false;
      }
      this.port.applyRemote(answer.update);
      this.serverVector = answer.stateVector;
      return true;
    } catch (error) {
      if (!this.isCurrent(session)) return false;
      const failure = classify(error);
      if (failure.type === 'end') this.finish(failure.reason);
      return false;
    }
  }

  /** One pull at a time per session: true once its diff is applied. */
  private pullOnce(session: number): Promise<boolean> {
    if (this.pulling?.session === session) return this.pulling.done;
    const current = { session, done: this.requestPull(session) };
    this.pulling = current;
    void current.done.then(() => {
      if (this.pulling === current) this.pulling = null;
    });
    return current.done;
  }

  /** Pulls until the API answers; false once the link left or a final answer ended it. */
  private async pullUntilAnswered(session: number) {
    for (let attempt = 0; this.isCurrent(session); attempt++) {
      if (await this.pullOnce(session)) return this.isCurrent(session);
      if (!this.isCurrent(session) || !(await this.wait(retryDelay(attempt), session))) return false;
    }
    return false;
  }

  /** True on the update's 200, even if the link left meanwhile; false on a final answer or once the link left. */
  private async post(update: Uint8Array, session: number): Promise<boolean> {
    const generation = this.port.generation();
    // A pull precedes every post and sets the generation.
    if (generation === null) return false;
    this.inFlight++;
    try {
      let pulledForConflict = false;
      for (let attempt = 0; ; attempt++) {
        try {
          await pushYjsDiff(this.port.docRef, generation, update);
          return true;
        } catch (error) {
          // The link left: the failure is ignored, and the next handshake carries the document.
          if (!this.isCurrent(session)) return false;
          const failure = classify(error);
          if (failure.type === 'end') {
            this.finish(failure.reason);
            return false;
          }
          if (failure.type === 'conflict' && failure.generation !== null) {
            this.finish('replaced');
            return false;
          }
          // No document: the pull seeds it, and the post goes again at once.
          if (failure.type === 'conflict' && !pulledForConflict) {
            pulledForConflict = true;
            if (await this.pullUntilAnswered(session)) continue;
            return false;
          }
          if (!(await this.wait(retryDelay(attempt), session))) return false;
        }
      }
    } finally {
      this.inFlight--;
    }
  }

  /** Posts the diff the server lacks; a diff too large for one post sends the queued edits in batches first. */
  private async runHandshake(session: number): Promise<boolean> {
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
        if (!(await this.post(batch, session)) || !this.isCurrent(session)) return false;
      }
      // A pull that went out before the batches answers a vector without them.
      if (this.pulling) await this.pulling.done;
      if (!(await this.pullUntilAnswered(session))) return false;
      proof = this.port.handshakeProof();
      update = Y.encodeStateAsUpdate(this.doc, this.serverVector);
      if (update.length > httpChunkBytes) {
        if (session === this.currentSession) this.handshake = 'held';
        return false;
      }
    }
    if (!(await this.post(update, session))) return false;
    this.port.prove(proof);
    if (session === this.currentSession) this.handshake = 'proven';
    return this.isCurrent(session);
  }

  /** Posts one at a time: the handshake first, then queued edits in batches. */
  private async pump(session: number) {
    if (this.posting) return;
    this.posting = true;
    try {
      if (this.handshake === 'pending' && !(await this.runHandshake(session))) return;
      while (this.isCurrent(session) && this.handshake === 'proven' && this.queued.length > 0) {
        this.clearPushTimers();
        const { batches, oversize } = batchUpdates(this.queued);
        this.queued = [];
        if (oversize > 0) this.oversized = true;
        for (const batch of batches) {
          if (!(await this.post(batch, session))) return;
        }
      }
    } finally {
      this.posting = false;
      this.port.onChange();
      // A session that entered while these posts ran found the pump busy: the newer session pumps now.
      if (this.active && this.entered && this.currentSession !== session) void this.pump(this.currentSession);
    }
  }

  private clearPushTimers() {
    clearTimeout(this.debounceTimer);
    clearTimeout(this.maxWaitTimer);
    this.debounceTimer = undefined;
    this.maxWaitTimer = undefined;
  }

  private flush(session: number) {
    this.clearPushTimers();
    if (this.isCurrent(session)) void this.pump(session);
  }

  private schedule(session: number) {
    clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => this.flush(session), httpPushDebounceMs);
    this.maxWaitTimer ??= setTimeout(() => this.flush(session), httpPushMaxWaitMs);
  }

  // Pulls are for an editor someone looks at: a connection kept only to save its edits pulls nothing.
  private readonly pullForEditor = () => {
    if (this.active && this.port.watched() && document.visibilityState === 'visible') void this.pullOnce(this.currentSession);
  };

  private readonly handleFocus = () => {
    if (Date.now() - this.lastPullAt >= httpPullGapMs) this.pullForEditor();
  };

  private readonly handleVisibilityChange = () => {
    if (document.visibilityState === 'visible') this.handleFocus();
  };
}
