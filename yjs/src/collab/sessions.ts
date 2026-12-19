// review:unreviewed

import * as encoding from 'lib0/encoding';
import type { YjsDocKey, YjsDocRef } from 'shared';
import { type YjsRefusal, yjsMessageTypes, yjsRefusals } from 'shared/documents/yjs-protocol';
import type { WebSocket } from 'ws';
import { docKey, resourceLimits } from '../constants';
import { retireDocument, stampDocumentActive } from '../data/storage';
import { log } from '../lib/pino';
import { type CompactionResult, compactDocument } from './compaction';
import { chargeUnsent, type Limit, releaseSocket, unsentHolderToEnd } from './tenant-parts';

/** What the collab modules read of a socket; the connection handler keeps the whole `ws` socket. */
export type CollabSocket = Pick<WebSocket, 'readyState' | 'OPEN' | 'bufferedAmount' | 'close' | 'terminate'> & {
  /** `cb` runs once the frame left the process, or failed to because the socket closed. */
  send: (data: Uint8Array, cb: (err?: Error) => void) => void;
};

/** What this relay keeps in memory for a document while editors are connected and until its finish. */
export interface CollabSession {
  /** Read from the entity row; compaction, materialize and finish act in it as the system, never as a joiner. */
  doc: YjsDocRef;
  sockets: Set<CollabSocket>;
  /**
   * Frames held for sockets awaiting their handshake answer, sent right after it: a client drops sync frames sent
   * before the answer, and an update committed after the answer's read is in no part of it.
   */
  handshakes: Map<CollabSocket, Uint8Array[]>;
  /** Awareness client id → its holding socket, user and last relayed entry; no other user's socket relays that id. */
  awarenessHolders: Map<number, { ws: CollabSocket; userId: string; clock: number; state: string }>;
  /** Document lock: loads, compactions and finishes run one at a time through this chain. */
  chain: Promise<unknown>;
  /** The row's seed id at the first handshake, null before; a row gone or reseeded since ends the session. */
  seedId: string | null;
  /** Log row ids the sockets hold (appended, relayed or loaded); any other row is relayed once, by `catchUp`. */
  seen: Set<number>;
  /** The document's bytes at most, base and log, but for rows another relay logged whose notice is still under way; never lowered. */
  maxHeldBytes: number;
  /** A catch-up queued on the document lock; a later call joins it, because the queued catch-up has not read yet. */
  queuedCatchUp?: Promise<void>;
  finishTimer?: ReturnType<typeof setTimeout>;
  compactTimer?: ReturnType<typeof setTimeout>;
  /** Deadline of the armed compaction: `compaction.maxWaitMs` after the first update since the last run started. */
  compactDueAt?: number;
  /** Wait before retrying a window the backend could not take; undefined once a run ends another way. */
  retryDelayMs?: number;
  /** Why the entity refuses the logged document, learned by the last compaction that posted it; null if not refused. */
  refusal: YjsRefusal | null;
  stampTimer: ReturnType<typeof setInterval>;
}

const collabSessions = new Map<string, CollabSession>();

/** The document's session on this relay; undefined when it has none. */
export function getCollab(doc: YjsDocKey): CollabSession | undefined {
  return collabSessions.get(docKey(doc));
}

/** Every session this relay holds. */
export function getCollabs(): CollabSession[] {
  return [...collabSessions.values()];
}

/** Number of sessions this relay holds. */
export function getSessionCount(): number {
  return collabSessions.size;
}

/** Number of sockets across this relay's sessions. */
export function getJoinedSocketCount(): number {
  let count = 0;
  for (const session of collabSessions.values()) {
    count += session.sockets.size;
  }
  return count;
}

/** Runs `fn` after every earlier locked task on the document settles; a failed task releases the lock too. */
export function withDocumentLock<T>(collab: CollabSession, fn: () => Promise<T>): Promise<T> {
  const run = collab.chain.then(fn, fn);
  collab.chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

let onUnseenRow: (collab: CollabSession) => void = () => undefined;

/** Set by collab/relay.ts, which imports this module: an import back would be a cycle. */
export function setCatchUpHandler(handler: (collab: CollabSession) => void): void {
  onUnseenRow = handler;
}

/** A row gone after the first load was retired; an unrelayed newest log row means a missed notice. */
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

/** Stamps the row active now and periodically: no relay's sweep takes an idle session's document for an orphan. */
function openCollab(doc: YjsDocRef, sockets: CollabSocket[]): CollabSession {
  const collab: CollabSession = {
    doc,
    sockets: new Set(sockets),
    handshakes: new Map(),
    awarenessHolders: new Map(),
    chain: Promise.resolve(),
    seedId: null,
    seen: new Set(),
    maxHeldBytes: 0,
    refusal: null,
    // A session never keeps the process alive at shutdown.
    stampTimer: setInterval(() => stampActive(collab), resourceLimits.session.activeStampMs).unref(),
  };
  collabSessions.set(docKey(doc), collab);
  stampActive(collab);
  return collab;
}

/** Adds an authorized socket to the session; every joiner brings the same `doc`, read from the entity row. */
export function joinCollab(doc: YjsDocRef, ws: CollabSocket): CollabSession {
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

/** Why a session ended: its entity was deleted (`retired`) or its document reseeded under another seed id. */
export type EndReason = 'retired' | 'reseeded';

/**
 * Ends a retired or reseeded session: its sockets close with 1013, and a reconnect to a deleted entity gets 4410.
 * The session leaves the map at once: no later task of it reaches a newer session.
 */
export function endCollab(collab: CollabSession, reason: EndReason = 'retired'): void {
  const key = docKey(collab.doc);
  if (collabSessions.get(key) !== collab) return;
  dropCollab(collab);
  log.info(`Document ${key} was ${reason}: ending its session`);
  for (const ws of collab.sockets) ws.close(1013, `Document ${reason}`);
}

/** A socket joined (`joined`), the log is not materialized (`retry`), or it is materialized or gone (`done`). */
type FinishResult = 'joined' | 'retry' | 'done';

/** A socket joined since the finish started: it is still in the session, or its leave armed a newer finish. */
function joinedSince(collab: CollabSession): boolean {
  return collab.sockets.size > 0 || collab.finishTimer !== undefined;
}

/**
 * Compacts the log of a session no socket holds, under the document lock; a log not materialized keeps its rows.
 * The document row stays until the entity is gone: a returning client merges into the same history.
 */
async function finishCollab(collab: CollabSession): Promise<FinishResult> {
  const key = docKey(collab.doc);
  const outcome = await withDocumentLock(collab, async (): Promise<FinishResult> => {
    if (joinedSince(collab)) return 'joined';

    let result: CompactionResult;
    try {
      result = await compactDocument(collab.doc, collab.seedId, { materialized: () => recordRefusal(collab, 'ok') });
    } catch (err) {
      log.error(`Final compaction failed for ${key}`, { err });
      result = 'retry';
    }
    recordRefusal(collab, result);
    // A socket joined while the compaction wrote: its session goes on with the rows.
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

/** Finishes an orphan's log in a socketless session; a socket that joins meanwhile joins and keeps that session. */
export async function finishOrphan(doc: YjsDocRef): Promise<FinishResult> {
  if (getCollab(doc)) return 'joined';
  const collab = openCollab(doc, []);
  const outcome = await finishCollab(collab);
  if (outcome !== 'joined') dropCollab(collab);
  return outcome;
}

/** An awareness client a departed socket held, with the last clock relayed for that client. */
export interface ReleasedClient {
  clientId: number;
  clock: number;
}

/**
 * Removes a socket and returns the awareness clients it held; the last leave arms a finish after a grace period.
 * A session leaves the map only with no client and no timer armed: the relay always finds a joined socket's session.
 */
export function leaveCollab(doc: YjsDocKey, ws: CollabSocket): ReleasedClient[] {
  const key = docKey(doc);
  const collab = collabSessions.get(key);
  // A socket that never joined the session in the map, or left it already, changes nothing.
  if (!collab?.sockets.delete(ws)) return [];
  const released: ReleasedClient[] = [];
  for (const [clientId, holder] of collab.awarenessHolders) {
    if (holder.ws !== ws) continue;
    collab.awarenessHolders.delete(clientId);
    released.push({ clientId, clock: holder.clock });
  }
  if (collab.sockets.size > 0) return released;

  const finishIdle = async () => {
    collab.finishTimer = undefined;
    if (collabSessions.get(key) !== collab || collab.sockets.size > 0) return;
    if (collab.compactTimer) {
      clearTimeout(collab.compactTimer);
      collab.compactTimer = undefined;
    }
    collab.compactDueAt = undefined;

    const outcome = await finishCollab(collab);
    if (outcome === 'joined') return;
    if (outcome === 'retry') log.warn(`Log of ${key} not materialized at finish: keeping it for the next session or the sweep`);
    dropCollab(collab);
  };

  collab.finishTimer = setTimeout(finishIdle, resourceLimits.session.finishDelayMs);
  return released;
}

function heldClientCount(collab: CollabSession, ws: CollabSocket): number {
  let held = 0;
  for (const holder of collab.awarenessHolders.values()) if (holder.ws === ws) held++;
  return held;
}

/**
 * Decides an entry: `relay`, or `drop` (another user's client, a stale echo, or a free client past the socket's cap).
 * No verdict closes the socket: y-websocket echoes every client it sees, and one editor can announce any number.
 * Another socket of its user takes a client over at a higher clock, while it holds fewer than `awareness.maxClients`.
 * A removal takes no client and frees one the socket holds: y-websocket re-sends the removal of each peer it timed out.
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
  // Past the cap a free client is dropped; a client this user's sockets already hold keeps its holder.
  if (!holder) return 'drop';
  if (entry.clock >= holder.clock) Object.assign(holder, { clock: entry.clock, state: entry.state });
  return 'relay';
}

const refusalCodes = { 'too-large': yjsRefusals.TooLarge, 'too-deep': yjsRefusals.TooDeep } as const;

/** The `Refusal` frame of `refusal`; `None` for null. */
export function encodeRefusal(refusal: YjsRefusal | null): Uint8Array {
  return encoding.encode((encoder) => {
    encoding.writeVarUint(encoder, yjsMessageTypes.Refusal);
    encoding.writeVarUint(encoder, refusal ? refusalCodes[refusal] : yjsRefusals.None);
  });
}

/** Stores the refusal a compaction learned, or clears it; a refusal holds until a window is materialized or nothing is left to materialize. */
export function recordRefusal(collab: CollabSession, result: CompactionResult): void {
  const refusal = result === 'too-large' || result === 'too-deep' ? result : result === 'ok' || result === 'empty' ? null : collab.refusal;
  if (refusal === collab.refusal) return;
  collab.refusal = refusal;
  broadcastToCollab(collab, encodeRefusal(refusal));
}

/** Ends a socket at once and gives back its place: `terminate` frees its buffer, and its client reconnects and reloads. */
function endSocket(tenantId: string, ws: CollabSocket, limit: Limit, unsentBytes: number): void {
  log.warn('Socket ended: unsent frames past a limit', { tenantId, limit, unsentBytes });
  ws.terminate();
  releaseSocket(tenantId, ws);
}

/**
 * Sends a frame to an open socket: every frame the relay sends leaves through here, charged to the socket's tenant until written.
 * A socket past its own buffer ceiling is ended and gets nothing. A frame its tenant's part or the relay's whole has no room for
 * ends the largest holders until it fits, the receiver among them when it holds most.
 */
export function sendFrame(tenantId: string, ws: CollabSocket, frame: Uint8Array): void {
  if (ws.readyState !== ws.OPEN) return;
  if (ws.bufferedAmount > resourceLimits.socket.maxBufferedBytes) {
    endSocket(tenantId, ws, 'socket', ws.bufferedAmount);
    return;
  }
  for (let holder = unsentHolderToEnd(tenantId, frame.length); holder; holder = unsentHolderToEnd(tenantId, frame.length)) {
    endSocket(holder.tenantId, holder.socket, holder.limit, holder.unsentBytes);
  }
  if (ws.readyState !== ws.OPEN) return;
  ws.send(frame, chargeUnsent(tenantId, ws, frame.length));
}

/** Sends a frame to every open socket but `exclude`, through `sendFrame`. */
export function broadcastToCollab(collab: CollabSession, message: Uint8Array, exclude?: CollabSocket): void {
  for (const socket of collab.sockets) {
    if (socket === exclude || socket.readyState !== socket.OPEN) continue;
    // Only sync frames wait for the handshake answer: awareness keeps a joining client from timing out a slow load.
    const held = message[0] === yjsMessageTypes.Sync ? collab.handshakes.get(socket) : undefined;
    if (held) held.push(message);
    else sendFrame(collab.doc.tenantId, socket, message);
  }
}
