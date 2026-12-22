// review:unreviewed

import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import type { YjsDocKey, YjsDocRef } from 'shared';
import { yjsCloseCodes, yjsMessageTypes, yjsSyncSubtypes } from 'shared/documents/yjs-protocol';
import { buildYjsSeed } from 'shared/documents/yjs-seed';
import { parseJson } from 'shared/utils/parse-json';
import * as Y from 'yjs';
import { z } from 'zod';
import { maxLength } from '#/db/utils/constraints';
import type { LogNotice, LogRow, YjsDocumentRead } from '#/modules/yjs/helpers/yjs-log';
import { classifyUpdate, mergeLog } from '#/modules/yjs/helpers/yjs-state';
import { docKey, resourceLimits } from '../constants';
import { appendUpdate, findDocument, findDocumentRef, findLog, seedDocument } from '../data/storage';
import { log } from '../lib/pino';
import type { SocketContext } from '../server/upgrade';
import { type CompactionResult, compactDocument } from './compaction';
import {
  broadcastToCollab,
  type CollabSession,
  type CollabSocket,
  claimAwarenessClient,
  encodeRefusal,
  endCollab,
  finishNoticed,
  getCollab,
  getCollabs,
  leaveCollab,
  recordRefusal,
  sendFrame,
  setCatchUpHandler,
  withDocumentLock,
} from './sessions';

const savedFrame = encoding.encode((encoder) => encoding.writeVarUint(encoder, yjsMessageTypes.Saved));

const { awareness, compaction } = resourceLimits;

const awarenessWindowMs = 1000 / awareness.framesPerSecond;

/** Coalesced awareness entries buffered within a socket's rate-limit interval. */
interface AwarenessWindow {
  /** Epoch ms of last relayed awareness frame, or 0 before the first. */
  relayedAt: number;
  held: Map<number, AwarenessEntry>;
  timer?: ReturnType<typeof setTimeout>;
}

const awarenessWindows = new WeakMap<CollabSocket, AwarenessWindow>();

function readMessageType(decoder: decoding.Decoder): number | null {
  try {
    return decoding.readVarUint(decoder);
  } catch {
    return null;
  }
}

/** Reads the leading message type varint of a frame, or null if malformed. */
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

/** Sent before every Step1 response; clients with a mismatched seed id reset before merging. */
function encodeSeedId(seedId: string): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, yjsMessageTypes.SeedId);
  encoding.writeVarString(encoder, seedId);
  return encoding.toUint8Array(encoder);
}

function sendSaved(collab: CollabSession, ws: CollabSocket): void {
  sendFrame(collab.doc.tenantId, ws, savedFrame);
}

/** Closes a socket with BadRequest (4400) when a frame is rejected. */
export function refuseFrame(doc: YjsDocKey, userId: string, ws: CollabSocket, reason = 'Malformed update'): void {
  log.warn(`${reason} refused for ${docKey(doc)}`, { userId });
  ws.close(yjsCloseCodes.BadRequest, reason);
}

/** Decoded y-protocols awareness entry; `state` is raw JSON. */
interface AwarenessEntry {
  clientId: number;
  clock: number;
  state: string;
}

function decodeAwarenessEntries(update: Uint8Array): AwarenessEntry[] | null {
  const decoder = decoding.createDecoder(update);
  const count = decoding.readVarUint(decoder);
  if (count > awareness.maxEntries) return null;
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

/** Strict hex color validation prevents CSS injection when peers render `color` in a `style` attribute. */
const presenceStateSchema = z.union([
  z.null(),
  z.object({ user: z.object({ name: z.string().max(maxLength.field), color: z.string().regex(/^#[0-9a-f]{6}$/i) }).optional() }),
]);

function isRelayablePresence(state: string): boolean {
  if (Buffer.byteLength(state) > awareness.maxStateBytes) return false;
  return presenceStateSchema.safeParse(parseJson(state)).success;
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

/** Relays authorized awareness entries; frames with no relayable entries do not start a rate-limit interval. */
function relayAwareness(ctx: SocketContext, collab: CollabSession, ws: CollabSocket, rate: AwarenessWindow, entries: AwarenessEntry[]): void {
  const relayed: AwarenessEntry[] = [];
  for (const entry of entries) {
    if (isRelayablePresence(entry.state) && claimAwarenessClient(collab, ws, ctx.userId, entry) === 'relay') relayed.push(entry);
  }
  if (relayed.length === 0) return;
  rate.relayedAt = Date.now();
  // Echo to sender to prevent solo editors from hitting y-websocket's 30 s idle timeout.
  broadcastToCollab(collab, encodeAwarenessMessage(relayed));
}

/** Buffers the latest entry per client until the rate interval expires to avoid stale peer cursors. */
function holdAwareness(
  ctx: SocketContext,
  collab: CollabSession,
  ws: CollabSocket,
  rate: AwarenessWindow,
  entries: AwarenessEntry[],
  waitMs: number,
): void {
  for (const entry of entries) {
    const holder = collab.awarenessHolders.get(entry.clientId);
    if (holder && holder.userId !== ctx.userId) continue;
    const held = rate.held.get(entry.clientId);
    if (held ? held.clock <= entry.clock : rate.held.size < awareness.maxEntries) rate.held.set(entry.clientId, entry);
  }
  if (rate.held.size === 0) return;
  rate.timer ??= setTimeout(() => {
    rate.timer = undefined;
    const latest = [...rate.held.values()];
    rate.held.clear();
    if (ws.readyState !== ws.OPEN || !getCollab(collab.doc)?.sockets.has(ws)) return;
    relayAwareness(ctx, collab, ws, rate, latest);
  }, waitMs);
}

/** Sends current session presence to a newly joined socket in one awareness frame. */
export function sendPresence(collab: CollabSession, ws: CollabSocket): void {
  const entries = [...collab.awarenessHolders].map(([clientId, { clock, state }]) => ({ clientId, clock, state }));
  if (entries.length > 0) sendFrame(collab.doc.tenantId, ws, encodeAwarenessMessage(entries));
}

/** Processes one incoming WebSocket frame of a socket in its document's session. */
export async function applyFrame(ctx: SocketContext, ws: CollabSocket, data: Uint8Array): Promise<void> {
  if (data.length < 2) return;

  const { doc } = ctx;
  const decoder = decoding.createDecoder(data);
  const messageType = readMessageType(decoder);
  const collab = getCollab(doc);
  // Ignore frames queued before the session ended.
  if (!collab?.sockets.has(ws)) return;

  if (messageType === yjsMessageTypes.Sync) {
    let syncType: number;
    let payload: Uint8Array;
    try {
      syncType = decoding.readVarUint(decoder);
      payload = decoding.readVarUint8Array(decoder);
    } catch {
      refuseFrame(doc, ctx.userId, ws);
      return;
    }

    if (syncType === yjsSyncSubtypes.Step1) {
      // Reject duplicate handshakes to avoid repeated full-document loads.
      if (ctx.handshaken) {
        refuseFrame(doc, ctx.userId, ws, 'Second handshake');
        return;
      }
      ctx.handshaken = true;
      log.trace(`Sync step 1 from ${docKey(doc)}`, { bytes: data.length });
      await answerStep1(ctx, collab, ws, payload);
    } else if (syncType === yjsSyncSubtypes.Step2) {
      ctx.awaitingReply = false;
      if (await receiveUpdate(collab, ctx.userId, ws, payload)) sendSaved(collab, ws);
    } else if (syncType === yjsSyncSubtypes.Update) {
      // Drop updates while awaiting Step2; the Step2 reply carries them and avoids logging stale seed edits.
      if (ctx.awaitingReply || (await receiveUpdate(collab, ctx.userId, ws, payload))) sendSaved(collab, ws);
    }
  } else if (messageType === yjsMessageTypes.Awareness) {
    let entries: AwarenessEntry[] | null;
    try {
      entries = decodeAwarenessEntries(decoding.readVarUint8Array(decoder));
    } catch {
      refuseFrame(doc, ctx.userId, ws, 'Malformed awareness');
      return;
    }
    if (!entries) return;

    const rate = awarenessWindows.getOrInsertComputed(ws, () => ({ relayedAt: 0, held: new Map() }));
    const waitMs = rate.relayedAt + awarenessWindowMs - Date.now();
    if (waitMs <= 0 && !rate.timer) relayAwareness(ctx, collab, ws, rate, entries);
    else holdAwareness(ctx, collab, ws, rate, entries, Math.max(waitMs, 0));
  }
}

/** Removes a socket from its session and broadcasts null presence (clock + 1) for its released awareness clients. */
export function removeSocket(doc: YjsDocKey, ws: CollabSocket): void {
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

/** Seeds a document from its entity description; returns `unconvertible` on conversion failure to avoid overwriting with empty state. */
async function seedFromDescription(doc: YjsDocRef): Promise<YjsDocumentRead | null | 'unconvertible'> {
  let unconvertible = false;
  try {
    return await seedDocument(doc, (description) => {
      try {
        return buildYjsSeed(doc, description);
      } catch (err) {
        unconvertible = true;
        log.warn(`The description of ${docKey(doc)} does not convert: its document does not open`, { err });
        throw err;
      }
    });
  } catch (err) {
    if (unconvertible) return 'unconvertible';
    throw err;
  }
}

/** Broadcasts unseen log rows to the session and marks them seen; returns the count sent. */
function relayRows(collab: CollabSession, rows: readonly LogRow[], exclude?: CollabSocket): number {
  let relayed = 0;
  for (const row of rows) {
    if (collab.seen.has(row.id)) continue;
    collab.seen.add(row.id);
    collab.maxHeldBytes += row.payload.length;
    if (classifyUpdate(row.payload) !== 'update') continue;
    broadcastToCollab(collab, encodeSync(yjsSyncSubtypes.Update, row.payload), exclude);
    relayed++;
  }
  return relayed;
}

/** Loads document state and relays unseen rows to peers (excluding `ws`); returns null if deleted, reseeded, or unconvertible. */
async function loadDocumentState(collab: CollabSession, ws?: CollabSocket): Promise<{ state: Uint8Array | null; seedId: string } | null> {
  const { doc } = collab;
  let document = await findDocument(doc);
  if (collab.seedId !== null && document?.seedId !== collab.seedId) {
    endCollab(collab, document ? 'reseeded' : 'retired');
    return null;
  }
  if (!document) {
    const seed = await seedFromDescription(doc);
    if (seed === 'unconvertible') {
      // Close with BadRequest to prevent infinite reconnect loops on an unconvertible description.
      for (const socket of collab.sockets) socket.close(yjsCloseCodes.BadRequest, 'Description does not convert');
      return null;
    }
    document = seed;
  }
  // The seed found the entity missing or deleted.
  if (!document) {
    endCollab(collab, 'deleted');
    return null;
  }
  const { state, merged } = mergeLog(document.base, document.rows);
  const heldBytes = document.rows.reduce((bytes, row) => bytes + row.payload.length, document.base.length);
  if (collab.seedId === null) {
    for (const row of merged) collab.seen.add(row.id);
    // Compact pre-existing log rows to deliver any materialization rejection to connected sockets.
    if (merged.length > 0) scheduleCompaction(collab);
  } else if (relayRows(collab, merged, ws) > 0) {
    scheduleCompaction(collab);
  }
  collab.seedId = document.seedId;
  // Monotonic: concurrent appends may already be counted.
  collab.maxHeldBytes = Math.max(collab.maxHeldBytes, heldBytes);
  return { state, seedId: document.seedId };
}

/** Responds to Sync Step1 with seed id, rejection state, Step2 diff, relay Step1, and buffered peer frames. */
async function answerStep1(ctx: SocketContext, collab: CollabSession, ws: CollabSocket, clientStateVector: Uint8Array): Promise<void> {
  if (ws.readyState !== ws.OPEN) return;
  try {
    Y.decodeStateVector(clientStateVector);
  } catch {
    refuseFrame(collab.doc, ctx.userId, ws, 'Malformed state vector');
    return;
  }
  const held: Uint8Array[] = [];
  collab.handshakes.set(ws, held);
  try {
    const loaded = await withDocumentLock(collab, () => loadDocumentState(collab, ws));
    if (!loaded || ws.readyState !== ws.OPEN) return;

    const send = (frame: Uint8Array) => sendFrame(collab.doc.tenantId, ws, frame);
    send(encodeSeedId(loaded.seedId));
    send(encodeRefusal(collab.refusal));
    ctx.awaitingReply = true;
    if (!loaded.state) {
      send(encodeSync(yjsSyncSubtypes.Step2, Y.encodeStateAsUpdate(new Y.Doc())));
      send(encodeSync(yjsSyncSubtypes.Step1, Y.encodeStateVector(new Y.Doc())));
    } else {
      try {
        send(encodeSync(yjsSyncSubtypes.Step2, Y.diffUpdate(loaded.state, clientStateVector)));
        send(encodeSync(yjsSyncSubtypes.Step1, Y.encodeStateVectorFromUpdate(loaded.state)));
      } catch (err) {
        log.error(`The stored state of ${docKey(collab.doc)} does not encode: answering with all of it`, { err });
        send(encodeSync(yjsSyncSubtypes.Step2, loaded.state));
        ctx.awaitingReply = false;
      }
    }
    for (const frame of held) send(frame);
  } finally {
    collab.handshakes.delete(ws);
  }
}

/** Appends a valid update to the log before broadcasting it; returns true if saved or empty. */
async function receiveUpdate(collab: CollabSession, userId: string, ws: CollabSocket, update: Uint8Array): Promise<boolean> {
  const kind = classifyUpdate(update);
  if (kind === 'empty') return true;
  if (kind === 'malformed') {
    refuseFrame(collab.doc, userId, ws);
    return false;
  }

  const seedId = collab.seedId ?? (await withDocumentLock(collab, () => loadDocumentState(collab)))?.seedId;
  if (!seedId) return false;
  const { maxHeldBytes } = collab;
  // Reserve bytes before append for concurrent in-flight updates.
  collab.maxHeldBytes += update.length;
  const appendResult = await appendUpdate(collab.doc, userId, update, seedId, maxHeldBytes, (id) => collab.seen.add(id));
  if (appendResult.status === 'too-large') {
    refuseFrame(collab.doc, userId, ws, 'Document too large');
    return false;
  }
  if (appendResult.status !== 'appended') {
    endCollab(collab, appendResult.status === 'reseeded' ? 'reseeded' : 'retired');
    return false;
  }
  if (getCollab(collab.doc) !== collab) return false;
  broadcastToCollab(collab, encodeSync(yjsSyncSubtypes.Update, update), ws);
  scheduleCompaction(collab);
  return true;
}

/** Relays unseen log rows under the document lock, coalescing concurrent callers. */
export function catchUp(collab: CollabSession): Promise<void> {
  if (collab.queuedCatchUp) return collab.queuedCatchUp;
  const run = withDocumentLock(collab, async () => {
    collab.queuedCatchUp = undefined;
    const { seedId, doc } = collab;
    if (seedId === null || getCollab(doc) !== collab) return;
    const rows = await findLog(doc, seedId);
    if (getCollab(doc) !== collab) return;
    if (!rows) endCollab(collab);
    else if (relayRows(collab, rows) > 0) scheduleCompaction(collab);
  });
  collab.queuedCatchUp = run;
  return run;
}

/** Fires a catch-up without awaiting; failures retry on the next notice, stamp, or handshake. */
function startCatchUp(collab: CollabSession): void {
  catchUp(collab).catch((err) => log.warn(`Relaying the log of ${docKey(collab.doc)} failed`, { err }));
}

setCatchUpHandler(startCatchUp);

/** Reads the organization of a document this relay holds no session for, then compacts it; a failed read leaves its log to the sweep. */
function finishUnheld(key: YjsDocKey): void {
  findDocumentRef(key).then(
    (doc) => {
      if (doc) finishNoticed(doc);
    },
    (err) => log.warn(`Reading ${docKey(key)} for its log notice failed: the sweep compacts its log`, { err }),
  );
}

/** Handles a log notice; checks all ids because batched commits can arrive out of order. A document no socket here loaded is compacted. */
export function onLogNotice(notice: LogNotice): void {
  const collab = getCollab(notice);
  if ('retired' in notice) {
    if (collab) endCollab(collab);
  } else if (!collab) {
    finishUnheld(notice);
  } else if (collab.seedId === null) {
    finishNoticed(collab.doc);
  } else if (notice.logIds.some((id) => !collab.seen.has(id))) startCatchUp(collab);
}

/** Catches up all active sessions after the log listener connects or reconnects. */
export function catchUpEverySession(): void {
  for (const collab of getCollabs()) startCatchUp(collab);
}

/** Debounces compaction while capping delay at `compaction.maxWaitMs` during continuous editing. */
function scheduleCompaction(collab: CollabSession): void {
  if (collab.compactTimer) clearTimeout(collab.compactTimer);
  const now = Date.now();
  collab.compactDueAt ??= now + compaction.maxWaitMs;
  collab.compactTimer = setTimeout(
    () => {
      collab.compactTimer = undefined;
      void runCompaction(collab);
    },
    Math.max(0, Math.min(compaction.debounceMs, collab.compactDueAt - now)),
  );
}

/** Runs compaction under the document lock and schedules exponential backoff on retryable errors. */
export async function runCompaction(collab: CollabSession): Promise<CompactionResult> {
  collab.compactDueAt = undefined;
  const outcome = await withDocumentLock(collab, async () => {
    try {
      const result = await compactDocument(collab.doc, collab.seedId, {
        // Relay any rows missed by notices before folding them into the base.
        read: (rows) => relayRows(collab, rows),
        removed: (ids) => {
          for (const id of ids) collab.seen.delete(id);
        },
        materialized: () => recordRefusal(collab, 'ok'),
      });
      if (result === 'retired' || result === 'reseeded') endCollab(collab, result);
      else recordRefusal(collab, result);
      return result;
    } catch (err) {
      log.error(`Compaction failed for ${docKey(collab.doc)}`, { err });
      return 'retry';
    }
  });
  scheduleRetry(collab, outcome);
  return outcome;
}

/** Schedules exponential backoff after a retryable compaction while sockets remain connected. */
function scheduleRetry(collab: CollabSession, result: CompactionResult): void {
  const stillOpen = () => getCollab(collab.doc) === collab && collab.sockets.size > 0;
  if (result !== 'retry' || !stillOpen()) {
    collab.retryDelayMs = undefined;
    return;
  }
  collab.retryDelayMs = Math.min(collab.retryDelayMs === undefined ? compaction.retryMs : collab.retryDelayMs * 2, compaction.retryMaxMs);
  // A newer update already armed a compaction timer.
  if (collab.compactTimer) return;
  collab.compactTimer = setTimeout(() => {
    collab.compactTimer = undefined;
    if (stillOpen()) void runCompaction(collab);
    else collab.retryDelayMs = undefined;
  }, collab.retryDelayMs);
}
