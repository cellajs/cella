// review:unreviewed

import * as Y from 'yjs';
import { ApiError, isUpdateRequired } from '~/lib/api';
import { pullYjsDiff, pushYjsDiff } from '~/modules/common/yjs/query';
import { applyRemoteUpdate, handshakeProof, type YjsConnection } from '~/modules/common/yjs/yjs-connections';
import type { UnsaveableReason } from '~/query/local-user-db';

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

interface HttpLinkHandlers {
  /** The ledger changed: the connection checks whether the server now holds every edit. */
  onChange: () => void;
  /** Runs on the routes' final answer, after the link left. */
  onEnd: (reason: UnsaveableReason) => void;
}

/** A connection's HTTP transport while the relay is out of reach: pulls peers' edits and posts its own. */
export interface HttpLink {
  /** Resolves true once a pull answered, false only when the link left first or a final answer ended it. */
  enter: () => Promise<boolean>;
  /** Drops queued edits, which the next handshake on either transport carries. A post in flight still settles. */
  leave: () => void;
  /** Queues a local edit for the next post, or for the next handshake's batches while the link is out. */
  queue: (update: Uint8Array) => void;
  /** True once the server holds every edit of the document. */
  readonly clean: boolean;
}

/** A 409's `generation` is the server's current generation, or null when the server holds no document. */
type Failure = { kind: 'end'; reason: Exclude<UnsaveableReason, 'replaced'> } | { kind: 'conflict'; generation: string | null } | { kind: 'retry' };

function classify(error: unknown): Failure {
  // A network failure, or an answer that failed validation.
  if (!(error instanceof ApiError)) return { kind: 'retry' };
  if (error.status === 403) return { kind: 'end', reason: 'denied' };
  if (error.status === 404) return { kind: 'end', reason: 'deleted' };
  // The API of another release cannot read this request: the edits wait for the page's update.
  if (isUpdateRequired(error)) return { kind: 'retry' };
  if (error.status === 400 || error.status === 413) return { kind: 'end', reason: 'refused' };
  if (error.status === 409) {
    const generation = error.generation;
    return { kind: 'conflict', generation: typeof generation === 'string' ? generation : null };
  }
  // 401, 429 and 5xx.
  return { kind: 'retry' };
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
 * Ledger: a post's 200 is its update's `Saved`; the handshake's 200 proves the server holds the document as encoded.
 * Posts go one at a time and are never aborted: a 200 after the link left still proves the rows it covered.
 */
export function createHttpLink(conn: YjsConnection, handlers: HttpLinkHandlers): HttpLink {
  const doc = conn.yDoc;

  // Bumped by each enter and leave: a request of an earlier session settles, but changes nothing past its proof.
  let currentSession = 0;
  let active = false;
  let entering: Promise<boolean> | null = null;
  // `held` when the document is too large to post.
  let handshake: 'pending' | 'proven' | 'held' = 'pending';
  // The server's state vector as the last pull answered it.
  let serverVector: Uint8Array | undefined;
  let queued: Uint8Array[] = [];
  // True when a queued edit is too large to post and waits for the socket.
  let oversized = false;
  let posting = false;
  let inFlight = 0;
  let pulling: { session: number; done: Promise<boolean> } | null = null;
  let lastPullAt = Number.NEGATIVE_INFINITY;
  // True once the current session's entering pull answered: its handshake may be encoded.
  let entered = false;
  let pullTimer: ReturnType<typeof setInterval> | undefined;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let maxWaitTimer: ReturnType<typeof setTimeout> | undefined;
  // Backoffs being waited out, which a leave ends at once.
  const backoffs = new Set<() => void>();

  const isCurrent = (session: number) => active && session === currentSession;

  /** Waits out a backoff; false when the link left meanwhile. */
  const wait = (ms: number, session: number) =>
    new Promise<boolean>((resolve) => {
      const cancel = () => {
        clearTimeout(timer);
        resolve(false);
      };
      const timer = setTimeout(() => {
        backoffs.delete(cancel);
        resolve(isCurrent(session));
      }, ms);
      backoffs.add(cancel);
    });

  const finish = (reason: UnsaveableReason) => {
    link.leave();
    handlers.onEnd(reason);
  };

  const requestPull = async (session: number): Promise<boolean> => {
    lastPullAt = Date.now();
    try {
      const answer = await pullYjsDiff(conn.scope, Y.encodeStateVector(doc));
      if (!isCurrent(session)) return false;
      // The first answer sets the generation, like the relay's `Generation` frame; a later new generation is a reseed.
      if (conn.generation === null) conn.generation = answer.generation;
      else if (answer.generation !== conn.generation) {
        finish('replaced');
        return false;
      }
      applyRemoteUpdate(conn, answer.update, { kind: 'http' });
      serverVector = answer.stateVector;
      return true;
    } catch (error) {
      if (!isCurrent(session)) return false;
      const failure = classify(error);
      if (failure.kind === 'end') finish(failure.reason);
      return false;
    }
  };

  /** One pull at a time per session: true once its diff is applied. */
  const pullOnce = (session: number): Promise<boolean> => {
    if (pulling?.session === session) return pulling.done;
    const current = { session, done: requestPull(session) };
    pulling = current;
    void current.done.then(() => {
      if (pulling === current) pulling = null;
    });
    return current.done;
  };

  /** Pulls until the API answers; false once the link left or a final answer ended it. */
  const pullUntilAnswered = async (session: number) => {
    for (let attempt = 0; isCurrent(session); attempt++) {
      if (await pullOnce(session)) return isCurrent(session);
      if (!isCurrent(session) || !(await wait(retryDelay(attempt), session))) return false;
    }
    return false;
  };

  /** True on the update's 200, even if the link left meanwhile; false on a final answer or once the link left. */
  const post = async (update: Uint8Array, session: number): Promise<boolean> => {
    const generation = conn.generation;
    // A pull precedes every post and sets the generation.
    if (generation === null) return false;
    inFlight++;
    try {
      let pulledForConflict = false;
      for (let attempt = 0; ; attempt++) {
        try {
          await pushYjsDiff(conn.scope, generation, update);
          return true;
        } catch (error) {
          // The link left: the failure is ignored, and the next handshake carries the document.
          if (!isCurrent(session)) return false;
          const failure = classify(error);
          if (failure.kind === 'end') {
            finish(failure.reason);
            return false;
          }
          if (failure.kind === 'conflict' && failure.generation !== null) {
            finish('replaced');
            return false;
          }
          // No document: the pull seeds it, and the post goes again at once.
          if (failure.kind === 'conflict' && !pulledForConflict) {
            pulledForConflict = true;
            if (await pullUntilAnswered(session)) continue;
            return false;
          }
          if (!(await wait(retryDelay(attempt), session))) return false;
        }
      }
    } finally {
      inFlight--;
    }
  };

  /** Posts the diff the server lacks; a diff too large for one post sends the queued edits in batches first. */
  const runHandshake = async (session: number): Promise<boolean> => {
    const backlog = queued;
    queued = [];
    if (!conn.unsynced) {
      handshake = 'proven';
      return true;
    }
    let proof = handshakeProof(conn);
    let update = Y.encodeStateAsUpdate(doc, serverVector);
    if (update.length > httpChunkBytes) {
      for (const batch of batchUpdates(backlog).batches) {
        if (!(await post(batch, session)) || !isCurrent(session)) return false;
      }
      // A pull that went out before the batches answers a vector without them.
      if (pulling) await pulling.done;
      if (!(await pullUntilAnswered(session))) return false;
      proof = handshakeProof(conn);
      update = Y.encodeStateAsUpdate(doc, serverVector);
      if (update.length > httpChunkBytes) {
        if (session === currentSession) handshake = 'held';
        return false;
      }
    }
    if (!(await post(update, session))) return false;
    if (conn.yDoc === doc) {
      conn.writer?.prove(proof).catch((error) => console.error('[yjs] Storing the HTTP handshake proof failed', error));
    }
    if (session === currentSession) handshake = 'proven';
    return isCurrent(session);
  };

  /** Posts one at a time: the handshake first, then queued edits in batches. */
  const pump = async (session: number) => {
    if (posting) return;
    posting = true;
    try {
      if (handshake === 'pending' && !(await runHandshake(session))) return;
      while (isCurrent(session) && handshake === 'proven' && queued.length > 0) {
        clearPushTimers();
        const { batches, oversize } = batchUpdates(queued);
        queued = [];
        if (oversize > 0) oversized = true;
        for (const batch of batches) {
          if (!(await post(batch, session))) return;
        }
      }
    } finally {
      posting = false;
      handlers.onChange();
      // A session that entered while these posts ran found the pump busy: the newer session pumps now.
      if (active && entered && currentSession !== session) void pump(currentSession);
    }
  };

  const clearPushTimers = () => {
    clearTimeout(debounceTimer);
    clearTimeout(maxWaitTimer);
    debounceTimer = undefined;
    maxWaitTimer = undefined;
  };

  const flush = (session: number) => {
    clearPushTimers();
    if (isCurrent(session)) void pump(session);
  };

  const schedule = (session: number) => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => flush(session), httpPushDebounceMs);
    maxWaitTimer ??= setTimeout(() => flush(session), httpPushMaxWaitMs);
  };

  // Pulls are for an editor someone looks at: a connection kept only to save its edits pulls nothing.
  const pullForEditor = () => {
    if (active && conn.refCount > 0 && document.visibilityState === 'visible') void pullOnce(currentSession);
  };
  const handleFocus = () => {
    if (Date.now() - lastPullAt >= httpPullGapMs) pullForEditor();
  };
  const handleVisibilityChange = () => {
    if (document.visibilityState === 'visible') handleFocus();
  };

  const link: HttpLink = {
    enter() {
      if (active) return entering ?? Promise.resolve(true);
      active = true;
      const session = ++currentSession;
      handshake = 'pending';
      oversized = false;
      entering = (async () => {
        if (!(await pullUntilAnswered(session))) return false;
        entered = true;
        pullTimer = setInterval(pullForEditor, httpPullMs);
        window.addEventListener('focus', handleFocus);
        document.addEventListener('visibilitychange', handleVisibilityChange);
        void pump(session);
        return true;
      })();
      return entering;
    },
    leave() {
      active = false;
      currentSession++;
      entering = null;
      entered = false;
      handshake = 'pending';
      oversized = false;
      queued = [];
      clearPushTimers();
      clearInterval(pullTimer);
      pullTimer = undefined;
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      for (const cancel of backoffs) cancel();
      backoffs.clear();
    },
    queue(update) {
      queued.push(update);
      if (active && handshake === 'proven') schedule(currentSession);
    },
    get clean() {
      return handshake === 'proven' && !oversized && !posting && inFlight === 0 && queued.length === 0;
    },
  };
  return link;
}
