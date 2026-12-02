import * as encoding from 'lib0/encoding';
import type { YjsDocKey, YjsDocScope } from 'shared';
import { yjsMessageTypes, yjsRefusals } from 'shared/utils/yjs-protocol';
import type { WebSocket } from 'ws';
import { docKey, yjsAwarenessMaxClients, yjsFinishDelayMs, yjsLiveStampMs, yjsMaxBufferedBytes } from '../constants';
import { retireDocument, stampDocumentLive } from '../data/storage';
import { log } from '../lib/pino';
import { type CompactionResult, compactDocument } from './compaction';
import type { MaterializeRefusal } from './materialize';

/** A document's collab session: what this relay keeps in memory for it while editors are connected and until its finish. */
export interface CollabSession {
  /** The document as its entity row places it; compaction, materialize and finish act in it as the system, never as a joiner. */
  scope: YjsDocScope;
  clients: Set<WebSocket>;
  /**
   * Sockets whose handshake answer is in flight, each with the frames broadcast to it meanwhile, sent right after the
   * answer: its client drops every sync frame before the answer's `Generation`, and an update committed after the
   * answer's read is in no part of it.
   */
  handshakes: Map<WebSocket, Uint8Array[]>;
  /**
   * Awareness client id → the socket holding it, its user and the entry last relayed for it (its clock and validated
   * JSON state), which a joining socket receives; no other user's socket relays that id. Up to yjsAwarenessMaxClients
   * per socket.
   */
  awarenessOwners: Map<number, { ws: WebSocket; userId: string; clock: number; state: string }>;
  /**
   * Document lock: every load (a handshake's, an update's first, a catch-up's), compaction and finishing (an idle session's or the
   * sweep) run one at a time through this chain.
   */
  chain: Promise<unknown>;
  /**
   * The generation of the document row the session loaded at its first handshake, null before. A row gone or of another
   * generation since was retired: the session ends.
   */
  generation: string | null;
  /**
   * Log rows the session's sockets hold: rows it appended, relayed or loaded into a handshake. A row outside it (an
   * outside write, another relay's append) is relayed once, by `relayUnseen`; compaction drops the rows it removes.
   */
  seen: Set<number>;
  /** A catch-up queued on the document lock that has not started yet: a later call joins it, since its read comes after. */
  queuedCatchUp?: Promise<void>;
  finishTimer?: ReturnType<typeof setTimeout>;
  compactTimer?: ReturnType<typeof setTimeout>;
  /** When the armed compaction runs at the latest: yjsCompactMaxWaitMs after the first update since the last run started. */
  compactDueAt?: number;
  /** The wait before the next retry of a window the backend could not take; undefined once a run ended otherwise. */
  retryDelayMs?: number;
  /** Why the entity refuses the document as the log holds it, as the last compaction that posted it learned; null before. */
  refusal: MaterializeRefusal | null;
  /** Stamps the document row live every yjsLiveStampMs while the session lasts. */
  liveTimer: ReturnType<typeof setInterval>;
}

const collabSessions = new Map<string, CollabSession>();

/** The document's session on this relay; undefined when it has none. */
export function getCollab(doc: YjsDocKey): CollabSession | undefined {
  return collabSessions.get(docKey(doc));
}

/** Every session this relay holds, for a catch-up after its notifications may have been missed. */
export function getCollabs(): CollabSession[] {
  return [...collabSessions.values()];
}

/** Sessions this relay holds, for health and metrics. */
export function getActiveDocumentCount(): number {
  return collabSessions.size;
}

/** Sockets across this relay's sessions, for health and metrics. */
export function getActiveClientCount(): number {
  let count = 0;
  for (const session of collabSessions.values()) {
    count += session.clients.size;
  }
  return count;
}

/** Runs `fn` after every earlier locked task on the document has settled; a failed task releases the lock like a successful one. */
export function withDocumentLock<T>(collab: CollabSession, fn: () => Promise<T>): Promise<T> {
  const run = collab.chain.then(fn, fn);
  collab.chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** What the live stamp runs when the log holds a row the session never relayed: the relay's catch-up. */
let onUnseenRow: (collab: CollabSession) => void = () => undefined;

/** Set by sync/relay.ts, which imports this module: an import back would be a cycle. */
export function setUnseenRowHandler(handler: (collab: CollabSession) => void): void {
  onUnseenRow = handler;
}

/**
 * Stamps the document row live; a failed stamp is logged, and the next one comes a beat later. A row that is gone once
 * the session has loaded it was retired: the session ends, and its sockets reconnect, to be told the entity is gone. A
 * newest log row the session never relayed means a notification was missed: the catch-up relays it.
 */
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

/**
 * Opens the document's session in `scope`. It stamps its row live at once and every yjsLiveStampMs while it lasts,
 * so the sweep of another relay generation never takes it for an orphan, however long it idles.
 */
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

/**
 * Registers an authorized client for a document and cancels a pending finish when reconnecting. `scope` is the one
 * authorization read from the entity row, so every joiner of a document brings the same one and the first opens the
 * session in it.
 */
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

/** Takes a session out of the map, when it is still the one there, and clears its timers: none may later run on it. */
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

/** Why a session ended under its sockets: its document was retired (its entity deleted) or reseeded under another generation. */
export type EndReason = 'retired' | 'reseeded';

/**
 * Ends a session whose document was retired or reseeded: every socket closes with 1013 and reconnects. A deleted entity's reconnect is closed with 4410; any other reconnect opens a fresh
 * session, which tells each client the generation it finds. The session leaves the map at once, so no later task of it
 * reaches a newer one.
 */
export function endCollab(collab: CollabSession, reason: EndReason = 'retired'): void {
  const key = docKey(collab.scope);
  if (collabSessions.get(key) !== collab) return;
  dropCollab(collab);
  log.info(`Document ${key} was ${reason}: ending its session`);
  for (const ws of collab.clients) ws.close(1013, `Document ${reason}`);
}

/** How finishing a session ended: a socket joined it, its log is not written, or its log is written or gone. */
type FinishOutcome = 'joined' | 'retry' | 'done';

/** A socket joined since the finish started: it is still in the session, or its leave armed a newer finish. */
function joinedSince(collab: CollabSession): boolean {
  return collab.clients.size > 0 || collab.finishTimer !== undefined;
}

/**
 * Finishes a session no socket holds, under the document lock: compacts its log once more, which deletes the log rows
 * it wrote. The document row stays, so a client whose document survived the session merges into the same history when
 * it returns; it goes only with the entity (`gone`). An unwritten log keeps its rows: they hold edits the entity has
 * not received. A socket that joins meanwhile keeps the session.
 */
async function finishCollab(collab: CollabSession): Promise<FinishOutcome> {
  const key = docKey(collab.scope);
  const outcome = await withDocumentLock(collab, async (): Promise<FinishOutcome> => {
    if (joinedSince(collab)) return 'joined';

    let result: CompactionResult;
    try {
      result = await compactDocument(collab.scope, collab.generation, {
        read: () => undefined,
        removed: () => undefined,
        written: () => recordVerdict(collab, 'ok'),
      });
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

/**
 * Finishes the log of a document the sweep found unwritten, as an idle session's finish does. The session it opens for it has
 * no socket but sits in the map, so a socket that joins meanwhile joins it: its handshake waits for the document lock,
 * and it keeps the session. The session is forgotten unless a socket joined; a document that already has a session
 * here is left to it.
 */
export async function finishOrphan(scope: YjsDocScope): Promise<FinishOutcome> {
  if (getCollab(scope)) return 'joined';
  const collab = openCollab(scope, []);
  const outcome = await finishCollab(collab);
  if (outcome !== 'joined') dropCollab(collab);
  return outcome;
}

/** An awareness client a socket held when it left, at the last clock relayed for it. */
export interface ReleasedClient {
  clientId: number;
  clock: number;
}

/**
 * Takes a socket out of its session and frees the awareness clients it held, which it returns so its peers can drop
 * them. When the last client leaves, a grace period runs before the session is finished: its log compacted and forgotten.
 * A log the backend did not write stays for the next session or the sweep. A socket that joins while the finish runs
 * keeps the session; when it leaves again first, the finish its leave arms takes over and compacts what it logged too. A
 * session leaves the map only while it has no client and no timer armed on it, so the relay always finds a joined
 * socket's session.
 */
export function leaveCollab(doc: YjsDocKey, ws: WebSocket): ReleasedClient[] {
  const key = docKey(doc);
  const collab = collabSessions.get(key);
  // Only a client of the live session leaves it: a socket that never joined it, or left it already, changes nothing.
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

/** How many awareness clients a socket holds in its session. */
function heldClientCount(collab: CollabSession, ws: WebSocket): number {
  let held = 0;
  for (const owner of collab.awarenessOwners.values()) if (owner.ws === ws) held++;
  return held;
}

/**
 * Decides one awareness entry from a socket of `userId`, its state validated: `relay` it, `drop` it (another user's
 * socket holds its client), or `refuse` the socket, which announced more clients than it may hold. An announcement takes
 * a client no socket holds, or one another socket of the same user holds at a lower clock: a reconnect takes its client
 * over at its next renewal. At the same or a lower clock it is dropped, the echo that user's other tab sends of what its
 * peers hold. A socket takes clients while it holds fewer than yjsAwarenessMaxClients, and each client keeps the entry
 * of the highest clock relayed for it. A removal takes nothing and frees a client the socket holds: y-websocket re-sends
 * every change it applies, including the removal of each peer it timed out.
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
  // A free client would grow the session past the cap; one this socket or another socket of its user holds stays there.
  if (!owner) return 'refuse';
  if (entry.clock >= owner.clock) Object.assign(owner, { clock: entry.clock, state: entry.state });
  return 'relay';
}

const refusalCodes = { 'too-large': yjsRefusals.TooLarge, 'too-deep': yjsRefusals.TooDeep } as const;

/** The `Refusal` frame of `refusal`; `None` for null. */
export function encodeRefusal(refusal: MaterializeRefusal | null): Uint8Array {
  return encoding.encode((encoder) => {
    encoding.writeVarUint(encoder, yjsMessageTypes.Refusal);
    encoding.writeVarUint(encoder, refusal ? refusalCodes[refusal] : yjsRefusals.None);
  });
}

/**
 * Keeps the entity's verdict a compaction learned and tells every socket of the session when it changed. A refusal
 * holds until a window is written or nothing is left to write; a refusal that can pass, or none to learn, keeps it.
 */
export function recordVerdict(collab: CollabSession, result: CompactionResult): void {
  const refusal = result === 'too-large' || result === 'too-deep' ? result : result === 'ok' || result === 'empty' ? null : collab.refusal;
  if (refusal === collab.refusal) return;
  collab.refusal = refusal;
  broadcastToCollab(collab, encodeRefusal(refusal));
}

/**
 * Sends a frame to every open socket of the session but `exclude`: a sync update skips its sender, awareness reaches it
 * too. A socket whose handshake answer is in flight gets the frame right after the answer (`handshakes`). A socket past
 * yjsMaxBufferedBytes is closed and gets nothing more; its client reconnects and loads the document again.
 */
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
