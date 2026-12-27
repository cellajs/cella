// review:unreviewed

import * as encoding from 'lib0/encoding';
import type { YjsDocKey } from 'shared';
import { type YjsRejection, yjsCloseCodes, yjsMessageTypes, yjsRejections } from 'shared/documents/yjs-protocol';
import type { WebSocket } from 'ws';
import { docKey, resourceLimits } from '../constants';
import { retireDocument, stampDocumentActive } from '../data/storage';
import { log } from '../lib/pino';
import { type CompactionResult, compactDocument } from './compaction';
import { chargeUnsent, type LimitScope, releaseSocket, unsentHolderToEnd } from './tenant-limits';

/** Minimal WebSocket interface used by collab modules. */
export type CollabSocket = Pick<WebSocket, 'readyState' | 'OPEN' | 'bufferedAmount' | 'close' | 'terminate'> & {
  /** Invokes `cb` once the frame flushes or fails because the socket closed. */
  send: (data: Uint8Array, cb: (err?: Error) => void) => void;
};

/** In-memory relay state for an active document session. */
export interface CollabSession {
  /** From a Yjs token's claims, a log notice or the document row, all written from the entity row; system operations run under its tenant. */
  doc: YjsDocKey;
  sockets: Set<CollabSocket>;
  /** Sync frames buffered for sockets awaiting their handshake response, flushed immediately after it. */
  handshakes: Map<CollabSocket, Uint8Array[]>;
  /** Maps awareness client id to its owning socket, user, and last relayed entry. */
  awarenessHolders: Map<number, { ws: CollabSocket; userId: string; clock: number; state: string }>;
  /** Serializes loads, compactions, and finishes per document. */
  chain: Promise<unknown>;
  /** Seed id captured at first load, or null before loading; a missing or changed seed ends the session. */
  seedId: string | null;
  /** Log row ids already sent to connected sockets; unseen rows are relayed by `catchUp`. */
  seen: Set<number>;
  /** Upper bound of base plus log bytes on this relay; monotonically increasing. */
  maxHeldBytes: number;
  /** Pending catch-up promise coalescing concurrent callers before the read starts. */
  queuedCatchUp?: Promise<void>;
  finishTimer?: ReturnType<typeof setTimeout>;
  compactTimer?: ReturnType<typeof setTimeout>;
  /** Epoch ms deadline for the scheduled compaction (`compaction.maxWaitMs` from first update). */
  compactDueAt?: number;
  /** Current backoff delay in ms for compaction retries; cleared on non-retry outcome. */
  retryDelayMs?: number;
  /** Last materialization rejection reason (`too-large` or `too-deep`), or null if accepted. */
  rejection: YjsRejection | null;
  stampTimer: ReturnType<typeof setInterval>;
}

const collabSessions = new Map<string, CollabSession>();

/** Returns the active session for `doc`, or undefined. */
export function getCollab(doc: YjsDocKey): CollabSession | undefined {
  return collabSessions.get(docKey(doc));
}

/** Returns all active sessions on this relay. */
export function getCollabs(): CollabSession[] {
  return [...collabSessions.values()];
}

/** Returns the number of active sessions on this relay. */
export function getSessionCount(): number {
  return collabSessions.size;
}

/** Returns the total number of sockets across all active sessions. */
export function getJoinedSocketCount(): number {
  let count = 0;
  for (const session of collabSessions.values()) {
    count += session.sockets.size;
  }
  return count;
}

/** Runs `fn` sequentially under the document lock; failures still release the lock. */
export function withDocumentLock<T>(collab: CollabSession, fn: () => Promise<T>): Promise<T> {
  const run = collab.chain.then(fn, fn);
  collab.chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

let onUnseenRow: (collab: CollabSession) => void = () => undefined;

/** Registers the unseen-row catch-up handler from `collab/relay.ts` to avoid a circular import. */
export function setCatchUpHandler(handler: (collab: CollabSession) => void): void {
  onUnseenRow = handler;
}

/** Marks the document active; ends the session if deleted, or triggers catch-up on a missed notice. */
function stampActive(collab: CollabSession): void {
  const loaded = collab.seedId !== null;
  stampDocumentActive(collab.doc).then(
    ({ exists, lastLogId }) => {
      if (!exists && loaded) endCollab(collab);
      else if (loaded && lastLogId !== null && !collab.seen.has(lastLogId)) onUnseenRow(collab);
    },
    (err) => log.warn(`Marking ${docKey(collab.doc)} active failed`, { err }),
  );
}

/** Opens a session and stamps the document active periodically to prevent orphan sweeps. */
function openCollab(doc: YjsDocKey, sockets: CollabSocket[]): CollabSession {
  const collab: CollabSession = {
    doc,
    sockets: new Set(sockets),
    handshakes: new Map(),
    awarenessHolders: new Map(),
    chain: Promise.resolve(),
    seedId: null,
    seen: new Set(),
    maxHeldBytes: 0,
    rejection: null,
    // A session never keeps the process alive at shutdown.
    stampTimer: setInterval(() => stampActive(collab), resourceLimits.session.activeStampMs).unref(),
  };
  collabSessions.set(docKey(doc), collab);
  stampActive(collab);
  return collab;
}

/** Adds an authorized socket to the document's session, creating one if needed. */
export function joinCollab(doc: YjsDocKey, ws: CollabSocket): CollabSession {
  const collab = collabSessions.get(docKey(doc));
  if (!collab) return openCollab(doc, [ws]);

  if (collab.finishTimer) {
    clearTimeout(collab.finishTimer);
    collab.finishTimer = undefined;
  }
  collab.sockets.add(ws);
  return collab;
}

function dropCollab(collab: CollabSession): void {
  const key = docKey(collab.doc);
  clearTimeout(collab.finishTimer);
  clearTimeout(collab.compactTimer);
  clearInterval(collab.stampTimer);
  collab.finishTimer = undefined;
  collab.compactTimer = undefined;
  collab.compactDueAt = undefined;
  if (collabSessions.get(key) === collab) collabSessions.delete(key);
}

/** Reason a session ended: document rows deleted (`retired`), seed id changed (`reseeded`), or entity found deleted at a seed (`deleted`). */
export type EndReason = 'retired' | 'reseeded' | 'deleted';

/** Removes the session immediately and closes its sockets: 4410, which the client ends on, for a deleted entity, else 1013, after which it reconnects. */
export function endCollab(collab: CollabSession, reason: EndReason = 'retired'): void {
  const key = docKey(collab.doc);
  if (collabSessions.get(key) !== collab) return;
  dropCollab(collab);
  log.info(`Document ${key} was ${reason}: ending its session`);
  for (const ws of collab.sockets) {
    if (reason === 'deleted') ws.close(yjsCloseCodes.EntityDeleted, 'Entity deleted');
    else ws.close(1013, `Document ${reason}`);
  }
}

/** Outcome of finalizing an idle session: re-joined, retryable failure, or done. */
type FinishResult = 'joined' | 'retry' | 'done';

/** True if a socket joined after finalization started (still connected or armed a newer finish timer). */
function joinedSince(collab: CollabSession): boolean {
  return collab.sockets.size > 0 || collab.finishTimer !== undefined;
}

/** Compacts an empty session under the document lock; deletes rows only when the entity is gone. */
async function finishCollab(collab: CollabSession): Promise<FinishResult> {
  const key = docKey(collab.doc);
  const outcome = await withDocumentLock(collab, async (): Promise<FinishResult> => {
    if (joinedSince(collab)) return 'joined';

    let result: CompactionResult;
    try {
      result = await compactDocument(collab.doc, collab.seedId, { materialized: () => noteRejection(collab, 'ok') });
    } catch (err) {
      log.error(`Final compaction failed for ${key}`, { err });
      result = 'retry';
    }
    noteRejection(collab, result);
    if (joinedSince(collab)) return 'joined';
    if (result === 'retry' || result === 'too-large' || result === 'too-deep') return 'retry';
    if (result === 'gone') {
      try {
        await retireDocument(collab.doc);
      } catch (err) {
        log.error(`Failed to delete the rows of ${key}`, { err });
      }
    }
    return 'done';
  });
  return joinedSince(collab) ? 'joined' : outcome;
}

/** Compacts an orphaned document log in a temporary session; a joining socket adopts it. */
export async function finishOrphan(doc: YjsDocKey): Promise<FinishResult> {
  if (getCollab(doc)) return 'joined';
  const collab = openCollab(doc, []);
  const outcome = await finishCollab(collab);
  if (outcome !== 'joined') dropCollab(collab);
  return outcome;
}

/** Finishes a session with no sockets after `delayMs`, then forgets it; a joining socket cancels the timer. */
function armFinish(collab: CollabSession, delayMs: number): void {
  clearTimeout(collab.finishTimer);
  collab.finishTimer = setTimeout(async () => {
    collab.finishTimer = undefined;
    const key = docKey(collab.doc);
    if (collabSessions.get(key) !== collab || collab.sockets.size > 0) return;
    clearTimeout(collab.compactTimer);
    collab.compactTimer = undefined;
    collab.compactDueAt = undefined;

    const outcome = await finishCollab(collab);
    if (outcome === 'joined') return;
    if (outcome === 'retry') log.warn(`Log of ${key} not materialized at finish: keeping it for the next session or the sweep`);
    dropCollab(collab);
  }, delayMs);
}

/** Compacts a document logged to while no socket here loaded it, in a socketless session, on the compaction debounce. */
export function finishNoticed(doc: YjsDocKey): void {
  const collab = getCollab(doc) ?? openCollab(doc, []);
  if (collab.sockets.size > 0) return;
  const { debounceMs, maxWaitMs } = resourceLimits.compaction;
  const now = Date.now();
  collab.compactDueAt ??= now + maxWaitMs;
  armFinish(collab, Math.max(0, Math.min(debounceMs, collab.compactDueAt - now)));
}

/** Awareness client released when a socket disconnects, with its last relayed clock. */
export interface ReleasedClient {
  clientId: number;
  clock: number;
}

/** Removes a socket, returning its released awareness clients; the last disconnect schedules delayed finalization. */
export function leaveCollab(doc: YjsDocKey, ws: CollabSocket): ReleasedClient[] {
  const key = docKey(doc);
  const collab = collabSessions.get(key);
  if (!collab?.sockets.delete(ws)) return [];
  const released: ReleasedClient[] = [];
  for (const [clientId, holder] of collab.awarenessHolders) {
    if (holder.ws !== ws) continue;
    collab.awarenessHolders.delete(clientId);
    released.push({ clientId, clock: holder.clock });
  }
  if (collab.sockets.size === 0) armFinish(collab, resourceLimits.session.finishDelayMs);
  return released;
}

function heldClientCount(collab: CollabSession, ws: CollabSocket): number {
  let held = 0;
  for (const holder of collab.awarenessHolders.values()) if (holder.ws === ws) held++;
  return held;
}

/**
 * Authorizes an awareness entry for relay or drop without closing the socket.
 * Enforces per-user ownership, clock monotonicity on takeover, and the `awareness.maxClients` per-socket cap.
 */
export function claimAwarenessClient(
  collab: CollabSession,
  ws: CollabSocket,
  userId: string,
  entry: { clientId: number; clock: number; state: string },
): 'relay' | 'drop' {
  const holder = collab.awarenessHolders.get(entry.clientId);
  if (holder && holder.userId !== userId) return 'drop';
  if (entry.state === 'null') {
    if (holder?.ws === ws) collab.awarenessHolders.delete(entry.clientId);
    return 'relay';
  }
  if (holder && holder.ws !== ws && entry.clock <= holder.clock) return 'drop';
  if (holder?.ws !== ws && heldClientCount(collab, ws) < resourceLimits.awareness.maxClients) {
    collab.awarenessHolders.set(entry.clientId, { ws, userId, clock: entry.clock, state: entry.state });
    return 'relay';
  }
  // Drop unclaimed clients past the cap; existing claims for this user keep their holder.
  if (!holder) return 'drop';
  if (entry.clock >= holder.clock) Object.assign(holder, { clock: entry.clock, state: entry.state });
  return 'relay';
}

const rejectionCodes = { 'too-large': yjsRejections.TooLarge, 'too-deep': yjsRejections.TooDeep } as const;

/** Encodes a `Rejection` protocol frame (`None` when null). */
export function encodeRejection(rejection: YjsRejection | null): Uint8Array {
  return encoding.encode((encoder) => {
    encoding.writeVarUint(encoder, yjsMessageTypes.Rejection);
    encoding.writeVarUint(encoder, rejection ? rejectionCodes[rejection] : yjsRejections.None);
  });
}

/** Updates and broadcasts the session's materialization rejection state on change. */
export function noteRejection(collab: CollabSession, result: CompactionResult): void {
  const rejection = result === 'too-large' || result === 'too-deep' ? result : result === 'ok' || result === 'empty' ? null : collab.rejection;
  if (rejection === collab.rejection) return;
  collab.rejection = rejection;
  broadcastToCollab(collab, encodeRejection(rejection));
}

/** Force-terminates a socket exceeding buffer limits and releases its tenant quota. */
function endSocket(organizationId: string, ws: CollabSocket, limit: LimitScope, unsentBytes: number): void {
  log.warn('Socket ended: unsent frames past a limit', { organizationId, limit, unsentBytes });
  ws.terminate();
  releaseSocket(organizationId, ws);
}

/** Sends a frame if the socket and relay unsent-byte limits allow, terminating the largest buffered sockets to make room. */
export function sendFrame(organizationId: string, ws: CollabSocket, frame: Uint8Array): void {
  if (ws.readyState !== ws.OPEN) return;
  if (ws.bufferedAmount > resourceLimits.socket.maxBufferedBytes) {
    endSocket(organizationId, ws, 'socket', ws.bufferedAmount);
    return;
  }
  for (let holder = unsentHolderToEnd(organizationId, frame.length); holder; holder = unsentHolderToEnd(organizationId, frame.length)) {
    endSocket(holder.organizationId, holder.socket, holder.limit, holder.unsentBytes);
  }
  if (ws.readyState !== ws.OPEN) return;
  ws.send(frame, chargeUnsent(organizationId, ws, frame.length));
}

/** Broadcasts a frame to all open sockets in the session except `exclude`. */
export function broadcastToCollab(collab: CollabSession, message: Uint8Array, exclude?: CollabSocket): void {
  for (const socket of collab.sockets) {
    if (socket === exclude || socket.readyState !== socket.OPEN) continue;
    // Buffer only sync frames during handshake; awareness frames prevent idle timeouts during slow loads.
    const held = message[0] === yjsMessageTypes.Sync ? collab.handshakes.get(socket) : undefined;
    if (held) held.push(message);
    else sendFrame(collab.doc.organizationId, socket, message);
  }
}
