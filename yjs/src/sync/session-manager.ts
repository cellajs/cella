import * as encoding from 'lib0/encoding';
import type { YjsDocKey, YjsDocScope } from 'shared';
import { type YjsRefusal, yjsMessageTypes, yjsRefusals } from 'shared/documents/yjs-protocol';
import type { WebSocket } from 'ws';
import { docKey, yjsAwarenessMaxClients, yjsFinishDelayMs, yjsLiveStampMs, yjsMaxBufferedBytes } from '../constants';
import { retireDocument, stampDocumentLive } from '../data/storage';
import { log } from '../lib/pino';
import { type CompactionResult, compactDocument } from './compaction';

/** What this relay keeps in memory for a document while editors are connected and until its finish. */
export interface CollabSession {
  /** Read from the entity row; compaction, materialize and finish act in it as the system, never as a joiner. */
  scope: YjsDocScope;
  clients: Set<WebSocket>;
  /**
   * Frames held for sockets awaiting their handshake answer, sent right after it: a client drops sync frames sent
   * before the answer, and an update committed after the answer's read is in no part of it.
   */
  handshakes: Map<WebSocket, Uint8Array[]>;
  /** Awareness client id → its holding socket, user and last relayed entry; no other user's socket relays that id. */
  awarenessOwners: Map<number, { ws: WebSocket; userId: string; clock: number; state: string }>;
  /** Document lock: loads, compactions and finishes run one at a time through this chain. */
  chain: Promise<unknown>;
  /** The row's generation at the first handshake, null before; a row gone or reseeded since ends the session. */
  generation: string | null;
  /** Log row ids the sockets hold (appended, relayed or loaded); any other row is relayed once, by `relayUnseen`. */
  seen: Set<number>;
  /** A catch-up queued on the document lock; a later call joins it, because the queued catch-up has not read yet. */
  queuedCatchUp?: Promise<void>;
  finishTimer?: ReturnType<typeof setTimeout>;
  compactTimer?: ReturnType<typeof setTimeout>;
  /** Deadline of the armed compaction: yjsCompactMaxWaitMs after the first update since the last run started. */
  compactDueAt?: number;
  /** Wait before retrying a window the backend could not take; undefined once a run ends another way. */
  retryDelayMs?: number;
  /** Why the entity refuses the logged document, learned by the last compaction that posted it; null if not refused. */
  refusal: YjsRefusal | null;
  liveTimer: ReturnType<typeof setInterval>;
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
export function getActiveDocumentCount(): number {
  return collabSessions.size;
}

/** Number of sockets across this relay's sessions. */
export function getActiveClientCount(): number {
  let count = 0;
  for (const session of collabSessions.values()) {
    count += session.clients.size;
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

/** Set by sync/relay.ts, which imports this module: an import back would be a cycle. */
export function setUnseenRowHandler(handler: (collab: CollabSession) => void): void {
  onUnseenRow = handler;
}

/** A row gone after the first load was retired; an unrelayed newest log row means a missed notification. */
function stampLive(collab: CollabSession): void {
  const loaded = collab.generation !== null;
  stampDocumentLive(collab.scope).then(
    ({ exists, lastLogId }) => {
      if (!exists && loaded) endCollab(collab);
      else if (loaded && lastLogId !== null && !collab.seen.has(lastLogId)) onUnseenRow(collab);
    },
    (err) => log.warn(`Marking ${docKey(collab.scope)} live failed`, { err }),
  );
}

/** Stamps the row live now and periodically: no relay's sweep takes an idle session's document for an orphan. */
function openCollab(scope: YjsDocScope, clients: WebSocket[]): CollabSession {
  const collab: CollabSession = {
    scope,
    clients: new Set(clients),
    handshakes: new Map(),
    awarenessOwners: new Map(),
    chain: Promise.resolve(),
    generation: null,
    seen: new Set(),
    refusal: null,
    // A session never keeps the process alive at shutdown.
    liveTimer: setInterval(() => stampLive(collab), yjsLiveStampMs).unref(),
  };
  collabSessions.set(docKey(scope), collab);
  stampLive(collab);
  return collab;
}

/** Adds an authorized socket to the session; every joiner brings the same `scope`, read from the entity row. */
export function joinCollab(scope: YjsDocScope, ws: WebSocket): CollabSession {
  const collab = collabSessions.get(docKey(scope));
  if (!collab) return openCollab(scope, [ws]);

  if (collab.finishTimer) {
    clearTimeout(collab.finishTimer);
    collab.finishTimer = undefined;
  }
  collab.clients.add(ws);
  return collab;
}

function dropCollab(collab: CollabSession): void {
  const key = docKey(collab.scope);
  clearTimeout(collab.finishTimer);
  clearTimeout(collab.compactTimer);
  clearInterval(collab.liveTimer);
  collab.finishTimer = undefined;
  collab.compactTimer = undefined;
  collab.compactDueAt = undefined;
  if (collabSessions.get(key) === collab) collabSessions.delete(key);
}

/** Why a session ended: its entity was deleted (`retired`) or its document reseeded under another generation. */
export type EndReason = 'retired' | 'reseeded';

/**
 * Ends a retired or reseeded session: its sockets close with 1013, and a reconnect to a deleted entity gets 4410.
 * The session leaves the map at once: no later task of it reaches a newer session.
 */
export function endCollab(collab: CollabSession, reason: EndReason = 'retired'): void {
  const key = docKey(collab.scope);
  if (collabSessions.get(key) !== collab) return;
  dropCollab(collab);
  log.info(`Document ${key} was ${reason}: ending its session`);
  for (const ws of collab.clients) ws.close(1013, `Document ${reason}`);
}

/** A socket joined (`joined`), the log is not written (`retry`), or the log is written or gone (`done`). */
type FinishOutcome = 'joined' | 'retry' | 'done';

/** A socket joined since the finish started: it is still in the session, or its leave armed a newer finish. */
function joinedSince(collab: CollabSession): boolean {
  return collab.clients.size > 0 || collab.finishTimer !== undefined;
}

/**
 * Compacts the log of a session no socket holds, under the document lock; an unwritten log keeps its rows.
 * The document row stays until the entity is gone: a returning client merges into the same history.
 */
async function finishCollab(collab: CollabSession): Promise<FinishOutcome> {
  const key = docKey(collab.scope);
  const outcome = await withDocumentLock(collab, async (): Promise<FinishOutcome> => {
    if (joinedSince(collab)) return 'joined';

    let result: CompactionResult;
    try {
      result = await compactDocument(collab.scope, collab.generation, { written: () => recordVerdict(collab, 'ok') });
    } catch (err) {
      log.error(`Final compaction failed for ${key}`, { err });
      result = 'retry';
    }
    recordVerdict(collab, result);
    // A socket joined while the compaction wrote: its session goes on with the rows.
    if (joinedSince(collab)) return 'joined';
    if (result === 'retry' || result === 'too-large' || result === 'too-deep') return 'retry';
    if (result === 'gone') {
      try {
        await retireDocument(collab.scope);
      } catch (err) {
        log.error(`Failed to delete the rows of ${key}`, { err });
      }
    }
    return 'done';
  });
  return joinedSince(collab) ? 'joined' : outcome;
}

/** Finishes an orphan's log in a socketless session; a socket that joins meanwhile joins and keeps that session. */
export async function finishOrphan(scope: YjsDocScope): Promise<FinishOutcome> {
  if (getCollab(scope)) return 'joined';
  const collab = openCollab(scope, []);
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
export function leaveCollab(doc: YjsDocKey, ws: WebSocket): ReleasedClient[] {
  const key = docKey(doc);
  const collab = collabSessions.get(key);
  // A socket that never joined the session in the map, or left it already, changes nothing.
  if (!collab?.clients.delete(ws)) return [];
  const released: ReleasedClient[] = [];
  for (const [clientId, owner] of collab.awarenessOwners) {
    if (owner.ws !== ws) continue;
    collab.awarenessOwners.delete(clientId);
    released.push({ clientId, clock: owner.clock });
  }
  if (collab.clients.size > 0) return released;

  const finishIdle = async () => {
    collab.finishTimer = undefined;
    if (collabSessions.get(key) !== collab || collab.clients.size > 0) return;
    if (collab.compactTimer) {
      clearTimeout(collab.compactTimer);
      collab.compactTimer = undefined;
    }
    collab.compactDueAt = undefined;

    const outcome = await finishCollab(collab);
    if (outcome === 'joined') return;
    if (outcome === 'retry') log.warn(`Log of ${key} not written at finish: keeping it for the next session or the sweep`);
    dropCollab(collab);
  };

  collab.finishTimer = setTimeout(finishIdle, yjsFinishDelayMs);
  return released;
}

function heldClientCount(collab: CollabSession, ws: WebSocket): number {
  let held = 0;
  for (const owner of collab.awarenessOwners.values()) if (owner.ws === ws) held++;
  return held;
}

/**
 * Decides an entry: `relay`, `drop` (another user's client or a stale echo) or `refuse` (the socket is over the cap).
 * Another socket of its user takes a client over at a higher clock, while it holds fewer than `yjsAwarenessMaxClients`.
 * A removal takes no client and frees one the socket holds: y-websocket re-sends the removal of each peer it timed out.
 */
export function claimAwarenessClient(
  collab: CollabSession,
  ws: WebSocket,
  userId: string,
  entry: { clientId: number; clock: number; state: string },
): 'relay' | 'drop' | 'refuse' {
  const owner = collab.awarenessOwners.get(entry.clientId);
  if (owner && owner.userId !== userId) return 'drop';
  if (entry.state === 'null') {
    if (owner?.ws === ws) collab.awarenessOwners.delete(entry.clientId);
    return 'relay';
  }
  if (owner && owner.ws !== ws && entry.clock <= owner.clock) return 'drop';
  if (owner?.ws !== ws && heldClientCount(collab, ws) < yjsAwarenessMaxClients) {
    collab.awarenessOwners.set(entry.clientId, { ws, userId, clock: entry.clock, state: entry.state });
    return 'relay';
  }
  // Past the cap a free client is refused; a client this user's sockets already hold keeps its holder.
  if (!owner) return 'refuse';
  if (entry.clock >= owner.clock) Object.assign(owner, { clock: entry.clock, state: entry.state });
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

/** Stores a compaction's verdict; a refusal holds until a window is written or nothing is left to write. */
export function recordVerdict(collab: CollabSession, result: CompactionResult): void {
  const refusal = result === 'too-large' || result === 'too-deep' ? result : result === 'ok' || result === 'empty' ? null : collab.refusal;
  if (refusal === collab.refusal) return;
  collab.refusal = refusal;
  broadcastToCollab(collab, encodeRefusal(refusal));
}

/** Sends a frame to every open socket but `exclude`; a slow socket is closed, and its client reconnects and reloads. */
export function broadcastToCollab(collab: CollabSession, message: Uint8Array, exclude?: WebSocket): void {
  for (const client of collab.clients) {
    if (client === exclude || client.readyState !== client.OPEN) continue;
    if (client.bufferedAmount > yjsMaxBufferedBytes) {
      client.close(1013, 'Too slow');
      continue;
    }
    // Only sync frames wait for the handshake answer: awareness keeps a joining client from timing out a slow load.
    const held = message[0] === yjsMessageTypes.Sync ? collab.handshakes.get(client) : undefined;
    if (held) held.push(message);
    else client.send(message);
  }
}
