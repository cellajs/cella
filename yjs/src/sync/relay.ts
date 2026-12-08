import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import type { YjsDocKey, YjsDocScope } from 'shared';
import { yjsCloseCodes, yjsMessageTypes, yjsSyncSubtypes } from 'shared/documents/yjs-protocol';
import { buildYjsSeed } from 'shared/documents/yjs-seed';
import type { WebSocket } from 'ws';
import * as Y from 'yjs';
import { z } from 'zod';
import { maxLength } from '#/db/utils/constraints';
import type { LogNotice, LogRow } from '#/modules/yjs/helpers/yjs-log';
import { classifyUpdate, mergeLog } from '#/modules/yjs/helpers/yjs-state';
import {
  docKey,
  yjsAwarenessMaxEntries,
  yjsAwarenessMaxStateBytes,
  yjsAwarenessRateLimit,
  yjsCompactDebounceMs,
  yjsCompactMaxWaitMs,
  yjsCompactRetryMaxMs,
  yjsCompactRetryMs,
} from '../constants';
import { appendUpdate, findDocument, findLog, seedDocument } from '../data/storage';
import { log } from '../lib/pino';
import type { SocketContext } from '../server/upgrade';
import { type CompactionResult, compactDocument } from './compaction';
import {
  broadcastToCollab,
  type CollabSession,
  claimAwarenessClient,
  encodeRefusal,
  endCollab,
  getCollab,
  getCollabs,
  leaveCollab,
  recordVerdict,
  setUnseenRowHandler,
  withDocumentLock,
} from './session-manager';

const savedFrame = encoding.encode((encoder) => encoding.writeVarUint(encoder, yjsMessageTypes.Saved));

const awarenessWindowMs = 1000 / yjsAwarenessRateLimit;

/** Entries a socket sends inside its rate window wait here and are relayed as one frame when the window ends. */
interface AwarenessWindow {
  /** When the socket last relayed a frame, epoch ms; 0 before its first. */
  relayedAt: number;
  /** The latest held entry per client id. */
  held: Map<number, AwarenessEntry>;
  timer?: ReturnType<typeof setTimeout>;
}

const awarenessWindows = new WeakMap<WebSocket, AwarenessWindow>();

function readMessageType(decoder: decoding.Decoder): number | null {
  try {
    return decoding.readVarUint(decoder);
  } catch {
    return null;
  }
}

/** Message type of a raw frame, without decoding the rest; null when its leading varint does not decode. */
export function peekMessageType(data: Uint8Array): number | null {
  return readMessageType(decoding.createDecoder(data));
}

function encodeSync(subtype: (typeof yjsSyncSubtypes)[keyof typeof yjsSyncSubtypes], payload: Uint8Array): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, yjsMessageTypes.Sync);
  encoding.writeVarUint(encoder, subtype);
  encoding.writeVarUint8Array(encoder, payload);
  return encoding.toUint8Array(encoder);
}

/** Sent before every Step1 answer: a client on another generation drops its document before merging or replying. */
function encodeGeneration(generation: string): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, yjsMessageTypes.Generation);
  encoding.writeVarString(encoder, generation);
  return encoding.toUint8Array(encoder);
}

/** Tells a socket that one more of its Step2 or Update frames was handled. */
function sendSaved(ws: WebSocket): void {
  if (ws.readyState === ws.OPEN) ws.send(savedFrame);
}

/** Closes a socket whose frame is refused; the refused frame reaches neither the log nor a peer. */
export function refuseFrame(doc: YjsDocKey, userId: string, ws: WebSocket, reason = 'Malformed update'): void {
  log.warn(`${reason} refused for ${docKey(doc)}`, { userId });
  ws.close(yjsCloseCodes.BadRequest, reason);
}

/** One entry of a y-protocols awareness update; `state` is its JSON text. */
interface AwarenessEntry {
  clientId: number;
  clock: number;
  state: string;
}

function decodeAwarenessEntries(update: Uint8Array): AwarenessEntry[] | null {
  const decoder = decoding.createDecoder(update);
  const count = decoding.readVarUint(decoder);
  if (count > yjsAwarenessMaxEntries) return null;
  const entries: AwarenessEntry[] = [];
  for (let i = 0; i < count; i++) {
    entries.push({
      clientId: decoding.readVarUint(decoder),
      clock: decoding.readVarUint(decoder),
      state: decoding.readVarString(decoder),
    });
  }
  return entries;
}

/** Peers render `color` in a `style` attribute: any value but `#rrggbb` could paint over a page or load an image. */
const presenceStateSchema = z.union([
  z.null(),
  z.object({ user: z.object({ name: z.string().max(maxLength.field), color: z.string().regex(/^#[0-9a-f]{6}$/i) }).optional() }),
]);

function isRelayablePresence(state: string): boolean {
  if (Buffer.byteLength(state) > yjsAwarenessMaxStateBytes) return false;
  try {
    return presenceStateSchema.safeParse(JSON.parse(state)).success;
  } catch {
    return false;
  }
}

function encodeAwarenessMessage(entries: AwarenessEntry[]): Uint8Array {
  const update = encoding.createEncoder();
  encoding.writeVarUint(update, entries.length);
  for (const { clientId, clock, state } of entries) {
    encoding.writeVarUint(update, clientId);
    encoding.writeVarUint(update, clock);
    encoding.writeVarString(update, state);
  }
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, yjsMessageTypes.Awareness);
  encoding.writeVarUint8Array(encoder, encoding.toUint8Array(update));
  return encoding.toUint8Array(encoder);
}

/**
 * Relays the entries a socket may announce: an entry for another user's client would move or remove their cursor.
 * A frame with no entry to relay starts no rate window: y-websocket re-sends every change it applies.
 */
function relayAwareness(
  ctx: SocketContext,
  collab: CollabSession,
  ws: WebSocket,
  rate: AwarenessWindow,
  entries: AwarenessEntry[],
  frame?: Uint8Array,
): void {
  const relayed: AwarenessEntry[] = [];
  for (const entry of entries) {
    if (!isRelayablePresence(entry.state)) continue;
    const verdict = claimAwarenessClient(collab, ws, ctx.userId, entry);
    if (verdict === 'refuse') {
      refuseFrame(collab.scope, ctx.userId, ws, 'Too many awareness clients');
      return;
    }
    if (verdict === 'relay') relayed.push(entry);
  }
  if (relayed.length === 0) return;
  rate.relayedAt = Date.now();
  // Echoed to the sender: an editor alone gets nothing else, and y-websocket closes a socket idle for 30 s.
  broadcastToCollab(collab, frame && relayed.length === entries.length ? frame : encodeAwarenessMessage(relayed));
}

/** Holds each client's latest entry until the window ends: dropped, it would leave peers a stale cursor up to 15 s. */
function holdAwareness(
  ctx: SocketContext,
  collab: CollabSession,
  ws: WebSocket,
  rate: AwarenessWindow,
  entries: AwarenessEntry[],
  waitMs: number,
): void {
  for (const entry of entries) {
    const owner = collab.awarenessOwners.get(entry.clientId);
    if (owner && owner.userId !== ctx.userId) continue;
    const held = rate.held.get(entry.clientId);
    if (held ? held.clock <= entry.clock : rate.held.size < yjsAwarenessMaxEntries) rate.held.set(entry.clientId, entry);
  }
  if (rate.held.size === 0) return;
  rate.timer ??= setTimeout(() => {
    rate.timer = undefined;
    const latest = [...rate.held.values()];
    rate.held.clear();
    if (ws.readyState !== ws.OPEN || !getCollab(collab.scope)?.clients.has(ws)) return;
    relayAwareness(ctx, collab, ws, rate, latest);
  }, waitMs);
}

/** Sends a joining socket its session's presence in one frame: peers' cursors show before their next change. */
export function sendPresence(collab: CollabSession, ws: WebSocket): void {
  const entries = [...collab.awarenessOwners].map(([clientId, { clock, state }]) => ({ clientId, clock, state }));
  if (entries.length > 0) ws.send(encodeAwarenessMessage(entries));
}

/** Applies one frame of a socket joined to `scope`, the scope its authorization read. */
export async function handleMessage(ctx: SocketContext, scope: YjsDocScope, ws: WebSocket, data: Uint8Array): Promise<void> {
  if (data.length < 2) return;

  const decoder = decoding.createDecoder(data);
  const messageType = readMessageType(decoder);
  const collab = getCollab(scope);
  // The session ended while this frame waited: the frame is of a dropped generation and reaches no log or peer.
  if (!collab?.clients.has(ws)) return;

  if (messageType === yjsMessageTypes.Sync) {
    let syncType: number;
    let payload: Uint8Array;
    try {
      syncType = decoding.readVarUint(decoder);
      payload = decoding.readVarUint8Array(decoder);
    } catch {
      refuseFrame(scope, ctx.userId, ws);
      return;
    }

    if (syncType === yjsSyncSubtypes.Step1) {
      log.trace(`Sync step 1 from ${docKey(scope)}`, { bytes: data.length });
      await handleSyncStep1(ctx, collab, ws, payload);
    } else if (syncType === yjsSyncSubtypes.Step2) {
      ctx.awaitingReply = false;
      if (await handleSyncUpdate(collab, ctx.userId, ws, payload, data)) sendSaved(ws);
    } else if (syncType === yjsSyncSubtypes.Update) {
      // Dropped while the Step2 reply is due: the reply carries it, and a client on another generation logs nothing.
      if (ctx.awaitingReply || (await handleSyncUpdate(collab, ctx.userId, ws, payload, data))) sendSaved(ws);
    }
  } else if (messageType === yjsMessageTypes.Awareness) {
    let entries: AwarenessEntry[] | null;
    try {
      entries = decodeAwarenessEntries(decoding.readVarUint8Array(decoder));
    } catch {
      refuseFrame(scope, ctx.userId, ws, 'Malformed awareness');
      return;
    }
    // A frame with more entries than a client announces reaches no peer and holds no client.
    if (!entries) return;

    let rate = awarenessWindows.get(ws);
    if (!rate) {
      rate = { relayedAt: 0, held: new Map() };
      awarenessWindows.set(ws, rate);
    }
    const waitMs = rate.relayedAt + awarenessWindowMs - Date.now();
    if (waitMs <= 0 && !rate.timer) relayAwareness(ctx, collab, ws, rate, entries, data);
    else holdAwareness(ctx, collab, ws, rate, entries, Math.max(waitMs, 0));
  }
}

/**
 * Takes a socket out of its session and removes its presence from peers, except a client another socket took over.
 * Each released client gets a null state one clock past the last relayed: peers apply it as the client's own removal.
 */
export function handleLeave(doc: YjsDocKey, ws: WebSocket): void {
  const rate = awarenessWindows.get(ws);
  if (rate) {
    clearTimeout(rate.timer);
    rate.timer = undefined;
    rate.held.clear();
  }
  const released = leaveCollab(doc, ws);
  const collab = getCollab(doc);
  if (!collab || released.length === 0) return;
  broadcastToCollab(collab, encodeAwarenessMessage(released.map(({ clientId, clock }) => ({ clientId, clock: clock + 1, state: 'null' }))));
}

/** Seeds nothing for a description that does not convert: an empty document would replace it at the next write. */
async function seedFromDescription(scope: YjsDocScope): Promise<Awaited<ReturnType<typeof seedDocument>> | 'unconvertible'> {
  let unconvertible = false;
  try {
    return await seedDocument(scope, (description) => {
      try {
        return buildYjsSeed(scope, description);
      } catch (err) {
        unconvertible = true;
        log.warn(`The description of ${docKey(scope)} does not convert: its document does not open`, { err });
        throw err;
      }
    });
  } catch (err) {
    if (unconvertible) return 'unconvertible';
    throw err;
  }
}

/** Broadcasts the rows the session's sockets lack and marks them seen; returns how many it sent. */
function relayRows(collab: CollabSession, rows: readonly LogRow[], exclude?: WebSocket): number {
  let relayed = 0;
  for (const row of rows) {
    if (collab.seen.has(row.id)) continue;
    collab.seen.add(row.id);
    if (classifyUpdate(row.payload) !== 'update') continue;
    broadcastToCollab(collab, encodeSync(yjsSyncSubtypes.Update, row.payload), exclude);
    relayed++;
  }
  return relayed;
}

/**
 * Reads the document and relays the rows the session's sockets lack, except to `ws`, which gets the whole state.
 * @returns Null when the document was retired or reseeded, its entity is gone, or its description does not convert.
 */
async function loadDocumentState(collab: CollabSession, ws?: WebSocket): Promise<{ state: Uint8Array | null; generation: string } | null> {
  const { scope } = collab;
  let document = await findDocument(scope);
  if (collab.generation !== null && document?.generation !== collab.generation) {
    endCollab(collab, document ? 'reseeded' : 'retired');
    return null;
  }
  // A client that seeded offline from the same description holds the same seed and generation.
  if (!document) {
    const seeded = await seedFromDescription(scope);
    if (seeded === 'unconvertible') {
      // Refused like a malformed frame: a reconnect would find the same description.
      for (const client of collab.clients) client.close(yjsCloseCodes.BadRequest, 'Description does not convert');
      return null;
    }
    document = seeded;
  }
  // The entity was deleted after the socket was authorized: its reconnect is told so.
  if (!document) {
    endCollab(collab);
    return null;
  }
  const { state, accepted } = mergeLog(document.base, document.rows);
  if (collab.generation === null) {
    // First load: no socket holds any of the document yet, and each handshake answers with all of it.
    for (const row of accepted) collab.seen.add(row.id);
    // A log an earlier session or the HTTP routes left unwritten is posted now: its verdict reaches the sockets.
    if (accepted.length > 0) scheduleCompaction(collab);
  } else if (relayRows(collab, accepted, ws) > 0) {
    scheduleCompaction(collab);
  }
  collab.generation = document.generation;
  return { state, generation: document.generation };
}

/**
 * Answers the client's state vector, then sends the relay's: y-websocket's Step2 reply uploads what the relay lacks.
 * Peer frames broadcast during the handshake follow the answer; after an early return the next handshake carries them.
 */
async function handleSyncStep1(ctx: SocketContext, collab: CollabSession, ws: WebSocket, clientStateVector: Uint8Array): Promise<void> {
  if (ws.readyState !== ws.OPEN) return;
  try {
    Y.decodeStateVector(clientStateVector);
  } catch {
    refuseFrame(collab.scope, ctx.userId, ws, 'Malformed state vector');
    return;
  }
  const held: Uint8Array[] = [];
  collab.handshakes.set(ws, held);
  try {
    const doc = await withDocumentLock(collab, () => loadDocumentState(collab, ws));
    if (!doc || ws.readyState !== ws.OPEN) return;

    ws.send(encodeGeneration(doc.generation));
    ws.send(encodeRefusal(collab.refusal));
    ctx.awaitingReply = true;
    if (!doc.state) {
      ws.send(encodeSync(yjsSyncSubtypes.Step2, Y.encodeStateAsUpdate(new Y.Doc())));
      ws.send(encodeSync(yjsSyncSubtypes.Step1, Y.encodeStateVector(new Y.Doc())));
    } else {
      try {
        ws.send(encodeSync(yjsSyncSubtypes.Step2, Y.diffUpdate(doc.state, clientStateVector)));
        ws.send(encodeSync(yjsSyncSubtypes.Step1, Y.encodeStateVectorFromUpdate(doc.state)));
      } catch (err) {
        log.error(`The stored state of ${docKey(collab.scope)} does not encode: answering with all of it`, { err });
        ws.send(encodeSync(yjsSyncSubtypes.Step2, doc.state));
        ctx.awaitingReply = false;
      }
    }
    for (const frame of held) ws.send(frame);
  } finally {
    collab.handshakes.delete(ws);
  }
}

/**
 * Logs the update durably under its sender before broadcasting it to peers.
 * The row counts as seen before its append commits: the notice of the relay's own append relays nothing.
 * @returns True once the update is logged or carried nothing: its sender may be told it is saved.
 */
async function handleSyncUpdate(collab: CollabSession, userId: string, ws: WebSocket, update: Uint8Array, rawMessage: Uint8Array): Promise<boolean> {
  const kind = classifyUpdate(update);
  // A client's Step2 reply carries nothing when it holds nothing the relay lacks.
  if (kind === 'empty') return true;
  // Logged, it would break every later merge of the document.
  if (kind === 'malformed') {
    refuseFrame(collab.scope, userId, ws);
    return false;
  }

  // Before any handshake, the update takes the generation a load finds; none means the session ended.
  const generation = collab.generation ?? (await withDocumentLock(collab, () => loadDocumentState(collab)))?.generation;
  if (!generation) return false;
  const appended = await appendUpdate(collab.scope, userId, update, generation, (id) => collab.seen.add(id));
  // A document at its byte cap takes nothing more from the sender; its peers stay.
  if (appended.status === 'too-large') {
    refuseFrame(collab.scope, userId, ws, 'Document too large');
    return false;
  }
  // The update was classified above: a status other than `appended` here means the document was retired or reseeded.
  if (appended.status !== 'appended') {
    endCollab(collab, appended.status === 'stale-generation' ? 'reseeded' : 'retired');
    return false;
  }
  // The session ended while the append ran: its peers are gone and no timer may run on it.
  if (getCollab(collab.scope) !== collab) return false;
  broadcastToCollab(collab, rawMessage, ws);
  scheduleCompaction(collab);
  return true;
}

/** Relays the log rows the sockets lack, on the document lock; a call joins a catch-up still waiting for the lock. */
export function relayUnseen(collab: CollabSession): Promise<void> {
  if (collab.queuedCatchUp) return collab.queuedCatchUp;
  const run = withDocumentLock(collab, async () => {
    collab.queuedCatchUp = undefined;
    const { generation, scope } = collab;
    if (generation === null || getCollab(scope) !== collab) return;
    const rows = await findLog(scope, generation);
    if (getCollab(scope) !== collab) return;
    if (!rows) endCollab(collab);
    else if (relayRows(collab, rows) > 0) scheduleCompaction(collab);
  });
  collab.queuedCatchUp = run;
  return run;
}

/** Starts a catch-up nothing awaits; after a failure, the next notice, touch or handshake retries. */
function catchUp(collab: CollabSession): void {
  relayUnseen(collab).catch((err) => log.warn(`Relaying the log of ${docKey(collab.scope)} failed`, { err }));
}

// A live stamp that finds a row the session never relayed means a notification was missed.
setUnseenRowHandler(catchUp);

/** Catches up on any unseen row id in a notice, not only the newest: rows of one batch can commit out of id order. */
export function onLogNotice(notice: LogNotice): void {
  const collab = getCollab(notice);
  if (!collab) return;
  if ('retired' in notice) endCollab(collab);
  else if (notice.logIds.some((id) => !collab.seen.has(id))) catchUp(collab);
}

/** Catches every session up after the log listener (re)connects: notices sent while it was down never arrive. */
export function relayUnseenEverywhere(): void {
  for (const collab of getCollabs()) catchUp(collab);
}

/** Debounces compaction up to a deadline: someone typing without pause still reaches viewers and the row. */
function scheduleCompaction(collab: CollabSession): void {
  if (collab.compactTimer) clearTimeout(collab.compactTimer);
  const now = Date.now();
  collab.compactDueAt ??= now + yjsCompactMaxWaitMs;
  collab.compactTimer = setTimeout(
    () => {
      collab.compactTimer = undefined;
      void runCompaction(collab);
    },
    Math.max(0, Math.min(yjsCompactDebounceMs, collab.compactDueAt - now)),
  );
}

/** Compacts under the document lock, clearing the deadline first: a later update gets a deadline of its own. */
export async function runCompaction(collab: CollabSession): Promise<CompactionResult> {
  collab.compactDueAt = undefined;
  const outcome = await withDocumentLock(collab, async () => {
    try {
      const result = await compactDocument(collab.scope, collab.generation, {
        // Rows a missed notification left unrelayed reach the sockets before they fold into the base.
        read: (rows) => relayRows(collab, rows),
        removed: (ids) => {
          for (const id of ids) collab.seen.delete(id);
        },
        written: () => recordVerdict(collab, 'ok'),
      });
      if (result === 'retired' || result === 'reseeded') endCollab(collab, result);
      else recordVerdict(collab, result);
      return result;
    } catch (err) {
      log.error(`Compaction failed for ${docKey(collab.scope)}`, { err });
      return 'retry';
    }
  });
  scheduleRetry(collab, outcome);
  return outcome;
}

// A `retry` schedules its own run: only an edit schedules a window. Without a socket, the finish posts the log.
function scheduleRetry(collab: CollabSession, result: CompactionResult): void {
  const live = () => getCollab(collab.scope) === collab && collab.clients.size > 0;
  if (result !== 'retry' || !live()) {
    collab.retryDelayMs = undefined;
    return;
  }
  collab.retryDelayMs = Math.min(collab.retryDelayMs === undefined ? yjsCompactRetryMs : collab.retryDelayMs * 2, yjsCompactRetryMaxMs);
  // An update logged during the run armed its own window, which posts first
  if (collab.compactTimer) return;
  collab.compactTimer = setTimeout(() => {
    collab.compactTimer = undefined;
    if (live()) void runCompaction(collab);
    else collab.retryDelayMs = undefined;
  }, collab.retryDelayMs);
}
