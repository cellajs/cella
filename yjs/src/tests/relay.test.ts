// review:unreviewed

import type { YjsDocRef } from 'shared';
import { inlineTextFromBlock, parseBlocks } from 'shared/documents/text-from-block';
import { yjsCloseCodes } from 'shared/documents/yjs-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { resourceLimits } from '../constants';
import {
  awarenessClientIds,
  awarenessEntries,
  awarenessUpdate,
  buildAwarenessMessage,
  buildSyncStep1,
  buildSyncStep2,
  buildSyncUpdate,
  decodeSeedId,
  decodeSyncStep1,
  decodeSyncStep2,
  deferred,
  fakeStorage,
  flushMicrotasks,
  mapUpdate,
  mockDocRef,
  mockSocketContext,
  mockWebSocket,
  readMap,
  savedFrame,
  storageKey,
  undecodableUpdate,
} from './helpers';

// Real append/read/compact semantics in memory, with per-call gates so tests can interleave.
const gates = new Map<string, Promise<void>>();
const storage = fakeStorage((call) => gates.get(call));
vi.mock('../data/storage', () => storage);

vi.mock('../collab/materialize', () => ({ postMaterialize: vi.fn().mockResolvedValue('ok'), stateToBlocksJsonOrNull: vi.fn(() => '[]') }));

const relay = await import('../collab/relay');
const { applyFrame, removeSocket, onLogNotice, peekMessageType, catchUp, catchUpEverySession, runCompaction } = relay;
const { postMaterialize } = await import('../collab/materialize');
const { stateToBlocksJson } = await import('#/modules/yjs/helpers/description-update');
const { endCollab, getCollab, joinCollab, leaveCollab } = await import('../collab/sessions');

const blocksOf = (state: Uint8Array) => parseBlocks(stateToBlocksJson(state));

const ctx = mockSocketContext();

/** Decodes the sync frames a socket received: [Step2 update, Step1 state vector, ...]. */
function decodeFrames(sent: Uint8Array[]) {
  return sent.filter((frame) => frame[0] === 0).map((frame) => ({ sync: frame[1], payload: frame.subarray(3) }));
}

let counter = 0;
/** A session for a fresh document so the module-level session map never leaks between tests. */
function session(overrides: Partial<YjsDocRef> = {}) {
  const doc = mockDocRef({ entityId: `entity-${++counter}`, ...overrides });
  const c = mockSocketContext({ doc });
  const ws = mockWebSocket();
  joinCollab(doc, ws);
  return { ctx: c, doc, key: storageKey(doc), ws, collab: getCollab(doc)! };
}

/** A session whose document row a handshake seeded from a null description: compaction writes only under a row. */
function seededSession() {
  const opened = session();
  storage.bases.set(opened.key, new Uint8Array());
  return opened;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  gates.clear();
  storage.bases.clear();
  storage.logs.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('applyFrame: gating and validation', () => {
  it('messages < 2 bytes and unknown message types are silently dropped', async () => {
    const ws = mockWebSocket();
    await applyFrame(ctx, ws, new Uint8Array([0]));
    await applyFrame(ctx, ws, new Uint8Array([9, 0, 0]));
    expect(ws.sent).toHaveLength(0);
    expect(storage.appendUpdate).not.toHaveBeenCalled();
  });
});

describe('applyFrame: sync step 1', () => {
  it('first connection without entity content: seeds one empty paragraph and answers with it plus a Step1', async () => {
    const { ctx: c, doc, ws } = session();
    await applyFrame(c, ws, buildSyncStep1(Y.encodeStateVector(new Y.Doc())));

    expect(storage.seedDocument).toHaveBeenCalledWith(doc, expect.any(Function));
    // From an empty fragment, two first writers would create two block groups, of which the editor shows one.
    expect(blocksOf(decodeSyncStep2(ws.sent[2]))?.map((block) => block.type)).toEqual(['paragraph']);
    // The seed id comes first: a client of another seed id drops its document before it merges the state.
    expect(decodeSeedId(ws.sent[0])).toBe(storage.seedIds.get(storageKey(doc)));
    const frames = decodeFrames(ws.sent);
    expect(frames.map((f) => f.sync)).toEqual([1, 0]);
  });

  it('announces the same seed id at every handshake of a document, and a new one once it was retired and reseeded', async () => {
    const { ctx: c, doc, key, ws } = session();
    const handshake = async () => {
      const socket = mockWebSocket();
      joinCollab(doc, socket);
      await applyFrame(mockSocketContext({ doc }), socket, buildSyncStep1(Y.encodeStateVector(new Y.Doc())));
      return socket;
    };
    await applyFrame(c, ws, buildSyncStep1(Y.encodeStateVector(new Y.Doc())));
    const first = decodeSeedId(ws.sent[0]);
    expect(decodeSeedId((await handshake()).sent[0])).toBe(first);

    storage.bases.delete(key);
    storage.seedIds.delete(key);
    expect((await handshake()).closed?.code).toBe(1013);
    const next = session({ entityId: doc.entityId });
    await applyFrame(next.ctx, next.ws, buildSyncStep1(Y.encodeStateVector(new Y.Doc())));
    expect(decodeSeedId(next.ws.sent[0])).not.toBe(first);
    expect(storage.seedDocument).toHaveBeenCalledTimes(2);
  });

  it('must not load and send the document again via a second Step1 on one socket: it closes with 4400 and gets nothing', async () => {
    const { ctx: c, ws } = session();
    await applyFrame(c, ws, buildSyncStep1(Y.encodeStateVector(new Y.Doc())));
    const answered = ws.sent.length;
    storage.findDocument.mockClear();

    await applyFrame(c, ws, buildSyncStep1(Y.encodeStateVector(new Y.Doc())));

    expect(storage.findDocument).not.toHaveBeenCalled();
    expect(ws.sent).toHaveLength(answered);
    expect(ws.closed).toEqual({ code: 4400, reason: 'Second handshake' });
  });

  it('must not seed under a new seed id in a session that loaded another: the session ends with 1013 and a fresh one reseeds', async () => {
    const { ctx: c, doc, key, ws, collab } = session();
    const peer = mockWebSocket();
    joinCollab(doc, peer);
    await applyFrame(c, ws, buildSyncStep1(Y.encodeStateVector(new Y.Doc())));
    expect(collab.seedId).toBe(storage.seedIds.get(key));

    // The document was retired; a socket handshakes before the notice or the active stamp ends the session.
    storage.bases.delete(key);
    storage.seedIds.delete(key);
    await applyFrame(mockSocketContext({ doc }), peer, buildSyncStep1(Y.encodeStateVector(new Y.Doc())));

    expect(storage.seedDocument).toHaveBeenCalledTimes(1);
    expect(peer.sent).toHaveLength(0);
    expect(peer.closed).toEqual({ code: 1013, reason: 'Document retired' });
    expect(ws.closed).toEqual({ code: 1013, reason: 'Document retired' });
    expect(getCollab(doc)).toBeUndefined();

    // Positive control: the reconnect opens a fresh session, which seeds the document anew.
    const next = session({ entityId: doc.entityId });
    await applyFrame(next.ctx, next.ws, buildSyncStep1(Y.encodeStateVector(new Y.Doc())));
    expect(storage.seedDocument).toHaveBeenCalledTimes(2);
    expect(decodeSeedId(next.ws.sent[0])).toBe(storage.seedIds.get(key));
  });

  it('must not seed a document for an entity deleted since its token was signed: the session ends with 4410, which the client ends on', async () => {
    const { ctx: c, doc, key, ws } = session();
    storage.gone.add(key);

    await applyFrame(c, ws, buildSyncStep1(Y.encodeStateVector(new Y.Doc())));

    expect(storage.bases.has(key)).toBe(false);
    expect(ws.sent).toEqual([]);
    expect(ws.closed).toEqual({ code: 4410, reason: 'Entity deleted' });
    expect(getCollab(doc)).toBeUndefined();
    storage.gone.delete(key);
  });

  it('first connection with entity content: seeds the doc server-side from the stored description', async () => {
    const description = JSON.stringify([
      { id: 'b1', type: 'paragraph', props: {}, content: [{ type: 'text', text: 'seeded', styles: {} }], children: [] },
    ]);
    const { ctx: c, key, ws } = session();
    storage.descriptions.set(key, description);

    await applyFrame(c, ws, buildSyncStep1(Y.encodeStateVector(new Y.Doc())));

    expect(inlineTextFromBlock(blocksOf(storage.bases.get(key)!)?.[0])).toBe('seeded');
    expect(inlineTextFromBlock(blocksOf(decodeSyncStep2(ws.sent[2]))?.[0])).toBe('seeded');
    // Seeding writes nothing to the log, so a session that only opened the document never materializes.
    expect(storage.appendUpdate).not.toHaveBeenCalled();
  });

  it('must not open a document over a description that does not convert: nothing is seeded and its socket is refused', async () => {
    const { ctx: c, key, ws } = session();
    storage.descriptions.set(key, JSON.stringify([{ type: 'no-such-block' }]));

    await applyFrame(c, ws, buildSyncStep1(Y.encodeStateVector(new Y.Doc())));

    // An empty document in its place would replace the description at the next write.
    expect(storage.bases.has(key)).toBe(false);
    expect(ws.sent).toEqual([]);
    expect(ws.closed?.code).toBe(yjsCloseCodes.BadRequest);
  });

  it('concurrent Step1s from two sockets seed once, through the document lock', async () => {
    const gate = deferred();
    gates.set('seedDocument', gate.promise);
    const { ctx: c, doc, ws: ws1, collab } = session();
    const ws2 = mockWebSocket();
    joinCollab(doc, ws2);

    const first = applyFrame(c, ws1, buildSyncStep1(Y.encodeStateVector(new Y.Doc())));
    const second = applyFrame(mockSocketContext({ doc }), ws2, buildSyncStep1(Y.encodeStateVector(new Y.Doc())));
    await flushMicrotasks();
    expect(storage.seedDocument).toHaveBeenCalledTimes(1);
    gate.release();
    await Promise.all([first, second]);

    // The second Step1 saw the row the first one created.
    expect(storage.seedDocument).toHaveBeenCalledTimes(1);
    expect(storage.findDocument).toHaveBeenCalledTimes(2);
    expect(ws1.sent).toHaveLength(4);
    expect(ws2.sent).toHaveLength(4);
    leaveCollab(collab.doc, ws2);
  });

  it("must not lose a peer's update committed after a joining socket's read: it follows the handshake answer", async () => {
    const { ctx: typist, doc, ws: typistWs } = seededSession();
    await applyFrame(typist, typistWs, buildSyncStep1(Y.encodeStateVector(new Y.Doc())));
    await applyFrame(typist, typistWs, buildSyncStep2());
    const joiner = mockWebSocket();
    joinCollab(doc, joiner);

    // The joiner's load has read the document and is still committing when the typist's update commits.
    const read = storage.findDocument.getMockImplementation()!;
    const committing = deferred();
    storage.findDocument.mockImplementationOnce(async (requested) => {
      const snapshot = await read(requested);
      await committing.promise;
      return snapshot;
    });
    const handshake = applyFrame(mockSocketContext({ doc }), joiner, buildSyncStep1(Y.encodeStateVector(new Y.Doc())));
    await flushMicrotasks();
    await applyFrame(typist, typistWs, buildSyncUpdate(mapUpdate('typed', 1)));
    committing.release();
    await handshake;

    // A client drops every sync frame before the `SeedId`: the update follows the answer, which lacks the update.
    expect(joiner.sent.map(peekMessageType)).toEqual([4, 6, 0, 0, 0]);
    expect(joiner.sent.slice(2).map((frame) => frame[1])).toEqual([1, 0, 2]);
    expect(readMap(decodeSyncStep2(joiner.sent[2]))).toEqual({});
    expect(readMap(decodeSyncStep2(joiner.sent[4]))).toEqual({ typed: 1 });
    leaveCollab(doc, joiner);
  });

  it('existing base plus log: answers with the diff of the merged document and asks for the rest', async () => {
    const { ctx: c, doc, key, ws } = session();
    storage.bases.set(key, mapUpdate('base', true));
    await storage.appendUpdate(doc, 'user-1', mapUpdate('logged', 1));

    const client = new Y.Doc();
    client.getMap('data').set('mine', 'x');
    await applyFrame(c, ws, buildSyncStep1(Y.encodeStateVector(client)));

    expect(storage.seedDocument).not.toHaveBeenCalled();
    Y.applyUpdate(client, decodeSyncStep2(ws.sent[2]));
    expect(client.getMap('data').toJSON()).toEqual({ base: true, logged: 1, mine: 'x' });
    // The Step1 carries the merged state vector, so the client's reply would contain only `mine`.
    expect(decodeFrames(ws.sent)[1].sync).toBe(0);
    const serverVector = Y.decodeStateVector(decodeSyncStep1(ws.sent[3]));
    expect(serverVector.size).toBe(2);
  });

  it('must not lose the document to a logged row that will not merge: a joining client still gets the rest', async () => {
    const { ctx: c, doc, key, ws } = session();
    storage.bases.set(key, mapUpdate('base', true));
    await storage.appendUpdate(doc, 'user-1', mapUpdate('logged', 1));
    await storage.appendUpdate(doc, 'user-x', undecodableUpdate);

    await expect(applyFrame(c, ws, buildSyncStep1(Y.encodeStateVector(new Y.Doc())))).resolves.toBeUndefined();
    expect(readMap(decodeSyncStep2(ws.sent[2]))).toEqual({ base: true, logged: 1 });
  });

  it('corrupted stored state: falls back to sending the full state without a pull', async () => {
    const { ctx: c, key, ws } = session();
    storage.bases.set(key, new Uint8Array([1, 2, 3]));
    await applyFrame(c, ws, buildSyncStep1(Y.encodeStateVector(new Y.Doc())));
    expect(ws.sent).toHaveLength(3);
    expect(decodeSyncStep2(ws.sent[2])).toEqual(new Uint8Array([1, 2, 3]));
  });
});

describe('applyFrame: sync update', () => {
  it('appends the update to the log before broadcasting it to peers', async () => {
    const { ctx: c, doc, key, ws, collab } = session();
    const peer = mockWebSocket();
    joinCollab(doc, peer);
    const gate = deferred();
    gates.set('appendUpdate', gate.promise);

    const update = mapUpdate('k', 1);
    const done = applyFrame(c, ws, buildSyncUpdate(update));
    await flushMicrotasks();
    expect(peer.sent).toHaveLength(0);
    expect(ws.sent).toHaveLength(0);
    gate.release();
    await done;

    expect(storage.logs.get(key)).toHaveLength(1);
    expect(storage.logs.get(key)?.[0].userId).toBe(c.userId);
    expect(peer.sent[0]).toEqual(buildSyncUpdate(update));
    // The sender gets no copy of its update, only word that it is logged.
    expect(ws.sent).toEqual([savedFrame]);
    leaveCollab(collab.doc, peer);
  });

  it('must not relay bytes a sender appends behind its update: the peer gets the update the relay decoded', async () => {
    const { ctx: c, doc, ws, collab } = session();
    const peer = mockWebSocket();
    joinCollab(doc, peer);
    const update = mapUpdate('k', 1);
    // The decoder stops after the update: a frame up to the size cap could carry anything behind it to every peer.
    const padded = Uint8Array.of(...buildSyncUpdate(update), ...new Uint8Array(1024).fill(7));

    await applyFrame(c, ws, padded);

    expect(peer.sent).toEqual([buildSyncUpdate(update)]);
    leaveCollab(collab.doc, peer);
  });

  it('accepts a client Step2 as an update and skips an empty one', async () => {
    const { ctx: c, ws } = session();
    const empty = Y.encodeStateAsUpdate(new Y.Doc());
    const step2 = new Uint8Array([0, 1, ...encodeVarUint8Array(empty)]);
    await applyFrame(c, ws, step2);
    expect(storage.appendUpdate).not.toHaveBeenCalled();

    const full = new Uint8Array([0, 1, ...encodeVarUint8Array(mapUpdate('k', 1))]);
    await applyFrame(c, ws, full);
    expect(storage.appendUpdate).toHaveBeenCalledTimes(1);
  });

  it('must not log or relay an update Yjs cannot decode, and closes its sender with 4400', async () => {
    const { ctx: c, doc, key, ws, collab } = session();
    const peer = mockWebSocket();
    joinCollab(doc, peer);

    await applyFrame(c, ws, buildSyncUpdate(new Uint8Array([1, 2, 3])));

    expect(storage.appendUpdate).not.toHaveBeenCalled();
    expect(storage.logs.get(key)).toBeUndefined();
    expect(peer.sent).toHaveLength(0);
    expect(ws.closed).toEqual({ code: 4400, reason: 'Malformed update' });

    // Positive control: a decodable update from a peer is logged.
    await applyFrame(c, peer, buildSyncUpdate(mapUpdate('k', 1)));
    expect(storage.logs.get(key)).toHaveLength(1);
    expect(peer.closed).toBeNull();
    leaveCollab(collab.doc, peer);
  });

  it('must not grow a document past its byte cap: the sender closes with 4400 and the session stays', async () => {
    const { ctx: c, doc, ws, collab } = session();
    const peer = mockWebSocket();
    joinCollab(doc, peer);
    // The fake log keeps no byte count: the mocked append answers like the real append at the cap.
    storage.appendUpdate.mockResolvedValueOnce({ status: 'too-large' });

    await applyFrame(c, ws, buildSyncUpdate(mapUpdate('k', 1)));

    expect(ws.closed).toEqual({ code: 4400, reason: 'Document too large' });
    expect(ws.sent).toHaveLength(0);
    expect(peer.sent).toHaveLength(0);
    expect(getCollab(doc)).toBe(collab);
    leaveCollab(collab.doc, peer);
  });

  it('must not log an update a socket sent before its session ended under it, into no session or a newer one of its document', async () => {
    // Retired while the update waited in the socket's queue: the session ended and the socket is closing.
    const { ctx: c, doc, key, ws, collab } = session();
    endCollab(collab);
    expect(ws.closed).toEqual({ code: 1013, reason: 'Document retired' });
    await applyFrame(c, ws, buildSyncUpdate(mapUpdate('k', 1)));
    expect(storage.logs.get(key)).toBeUndefined();

    // A newer session of the document, opened by another socket, takes nothing from the old socket either.
    const next = session({ entityId: doc.entityId });
    await applyFrame(c, ws, buildSyncUpdate(mapUpdate('k', 2)));
    expect(storage.logs.get(key)).toBeUndefined();
    expect(next.ws.sent).toHaveLength(0);

    // Positive control: the newer session's own socket logs into it.
    await applyFrame(next.ctx, next.ws, buildSyncUpdate(mapUpdate('k', 3)));
    expect(storage.logs.get(key)).toHaveLength(1);
  });

  it("must not log an update sent between the relay's Step1 and the socket's reply: the reply carries it", async () => {
    const { ctx: c, key, ws } = session();
    await applyFrame(c, ws, buildSyncStep1(Y.encodeStateVector(new Y.Doc())));
    expect(c.awaitingReply).toBe(true);

    // Typed before the client read the relay's answer, which may tell it to drop its document.
    await applyFrame(c, ws, buildSyncUpdate(mapUpdate('early', 1)));
    expect(storage.appendUpdate).not.toHaveBeenCalled();

    await applyFrame(c, ws, buildSyncStep2(mapUpdate('early', 1)));
    await applyFrame(c, ws, buildSyncUpdate(mapUpdate('late', 2)));
    expect(storage.logs.get(key)?.map((row) => readMap(row.payload))).toEqual([{ early: 1 }, { late: 2 }]);
  });

  it('must not fail on a sync frame whose payload is cut short, and closes its sender with 4400', async () => {
    const { ctx: c, ws } = session();
    // A payload length whose continuation byte never arrives.
    await expect(applyFrame(c, ws, new Uint8Array([0, 2, 0x85]))).resolves.toBeUndefined();
    expect(storage.appendUpdate).not.toHaveBeenCalled();
    expect(ws.closed).toEqual({ code: 4400, reason: 'Malformed update' });
  });

  it('a burst of dependent updates dispatched without awaiting all reach the log, and one compaction merges them', async () => {
    const { ctx: c, key, ws, collab } = seededSession();
    // The first append is slow; the others overtake it.
    const gate = deferred();
    let slowed = false;
    gates.set('appendUpdate', gate.promise);
    storage.appendUpdate.mockImplementationOnce(async (_doc: YjsDocRef, userId: string | null, payload: Uint8Array) => {
      slowed = true;
      await gate.promise;
      gates.delete('appendUpdate');
      const list = storage.logs.get(key) ?? [];
      list.push({ id: 1000, payload, userId, createdAt: new Date().toISOString() });
      storage.logs.set(key, list);
      return { status: 'appended' as const, id: 1000 };
    });

    const doc = new Y.Doc();
    const updates: Uint8Array[] = [];
    doc.on('update', (u: Uint8Array) => updates.push(u));
    doc.getText('t').insert(0, 'c');
    doc.getText('t').insert(0, 'b');
    doc.getText('t').insert(0, 'a');

    const dispatched = updates.map((u) => applyFrame(c, ws, buildSyncUpdate(u)));
    await flushMicrotasks();
    expect(slowed).toBe(true);
    gate.release();
    await Promise.all(dispatched);

    expect(storage.logs.get(key)).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(3000);
    expect(storage.foldLog).toHaveBeenCalledTimes(1);
    const merged = storage.bases.get(key)!;
    const verify = new Y.Doc();
    Y.applyUpdate(verify, merged);
    expect(verify.getText('t').toString()).toBe('abc');
    expect(collab.compactTimer).toBeUndefined();
  });
});

describe('applyFrame: Saved', () => {
  const step1 = () => buildSyncStep1(Y.encodeStateVector(new Y.Doc()));

  it('tells the sender alone, once the update is logged', async () => {
    const { ctx: c, doc, key, ws, collab } = session();
    const peer = mockWebSocket();
    joinCollab(doc, peer);

    await applyFrame(c, ws, buildSyncUpdate(mapUpdate('k', 1)));

    expect(storage.logs.get(key)).toHaveLength(1);
    expect(ws.sent).toEqual([savedFrame]);
    expect(peer.sent.map(peekMessageType)).toEqual([0]);
    leaveCollab(collab.doc, peer);
  });

  it('answers a Step2 that carries nothing, which logs nothing', async () => {
    const { ctx: c, ws } = session();
    await applyFrame(c, ws, buildSyncStep2());
    expect(storage.appendUpdate).not.toHaveBeenCalled();
    expect(ws.sent).toEqual([savedFrame]);
  });

  it('answers an update dropped while the reply that carries it is pending, and the reply after it', async () => {
    const { ctx: c, key, ws } = session();
    await applyFrame(c, ws, step1());
    await applyFrame(c, ws, buildSyncUpdate(mapUpdate('early', 1)));
    expect(storage.appendUpdate).not.toHaveBeenCalled();
    expect(ws.sent.slice(4)).toEqual([savedFrame]);

    await applyFrame(c, ws, buildSyncStep2(mapUpdate('early', 1)));
    expect(storage.logs.get(key)?.map((row) => readMap(row.payload))).toEqual([{ early: 1 }]);
    expect(ws.sent.slice(4)).toEqual([savedFrame, savedFrame]);
  });

  it('must not answer a Step1: the handshake answer is the seed id, the refusal, a Step2 and a Step1', async () => {
    const { ctx: c, ws } = session();
    await applyFrame(c, ws, step1());
    expect(ws.sent.map(peekMessageType)).toEqual([4, 6, 0, 0]);
  });

  it('must not answer a frame it refuses: the socket closes with 4400 and is told nothing', async () => {
    // An update and a reply Yjs cannot decode, a sync payload cut short, a state vector cut short.
    const refused = [
      buildSyncUpdate(undecodableUpdate),
      buildSyncStep2(undecodableUpdate),
      new Uint8Array([0, 2, 0x85]),
      buildSyncStep1(new Uint8Array([0x80])),
    ];
    for (const frame of refused) {
      const { ctx: c, ws } = session();
      await applyFrame(c, ws, frame);
      expect(ws.closed?.code).toBe(4400);
      expect(ws.sent).toEqual([]);
    }
  });

  it('must not answer an update a retired document took no part of: the session ends with 1013 and its socket is told nothing', async () => {
    const { ctx: c, doc, key, ws, collab } = session();
    const peer = mockWebSocket();
    joinCollab(doc, peer);
    await applyFrame(c, ws, step1());
    await applyFrame(c, ws, buildSyncStep2());
    ws.sent.length = 0;

    // The entity was deleted, which retired the document: the append finds no row of its seed id.
    storage.bases.delete(key);
    storage.seedIds.delete(key);
    await applyFrame(c, ws, buildSyncUpdate(mapUpdate('k', 1)));

    expect(storage.logs.get(key)).toBeUndefined();
    expect(ws.closed).toEqual({ code: 1013, reason: 'Document retired' });
    expect(ws.sent).toEqual([]);
    expect(peer.sent).toEqual([]);
    expect(getCollab(collab.doc)).toBeUndefined();
  });

  it('must not answer an update logged while its session ended: that seed id is void', async () => {
    const { ctx: c, key, ws, collab } = session();
    await applyFrame(c, ws, step1());
    await applyFrame(c, ws, buildSyncStep2());
    ws.sent.length = 0;
    const gate = deferred();
    gates.set('appendUpdate', gate.promise);

    const done = applyFrame(c, ws, buildSyncUpdate(mapUpdate('k', 1)));
    await flushMicrotasks();
    endCollab(collab);
    gate.release();
    await done;

    expect(storage.logs.get(key)).toHaveLength(1);
    expect(ws.sent).toEqual([]);
  });

  it('must not answer an update whose append failed', async () => {
    const { ctx: c, ws } = session();
    storage.appendUpdate.mockRejectedValueOnce(new Error('db down'));
    await expect(applyFrame(c, ws, buildSyncUpdate(mapUpdate('k', 1)))).rejects.toThrow('db down');
    expect(ws.sent).toEqual([]);
  });

  it('must not send to a socket that closed while its update was logged', async () => {
    const { ctx: c, key, ws } = session();
    const gate = deferred();
    gates.set('appendUpdate', gate.promise);
    const done = applyFrame(c, ws, buildSyncUpdate(mapUpdate('k', 1)));
    await flushMicrotasks();
    ws.close(1000);
    gate.release();
    await done;

    // Queued before the close, the update still reaches the log.
    expect(storage.logs.get(key)).toHaveLength(1);
    expect(ws.sent).toEqual([]);
  });
});

describe('applyFrame: awareness', () => {
  it('is broadcast to peers from an authorized socket, one frame per rate window and socket', async () => {
    const { ctx: c, doc, ws, collab } = session();
    const peer = mockWebSocket();
    joinCollab(doc, peer);

    // The first frame goes out at once and opens the window; what follows inside it waits.
    await applyFrame(c, ws, buildAwarenessMessage(awarenessUpdate({ clientId: 1 })));
    await applyFrame(c, ws, buildAwarenessMessage(awarenessUpdate({ clientId: 1, clock: 2 })));
    await applyFrame(c, ws, buildAwarenessMessage(awarenessUpdate({ clientId: 1, clock: 3 })));
    expect(peer.sent).toHaveLength(1);

    const other = mockWebSocket();
    joinCollab(doc, other);
    await applyFrame(c, other, buildAwarenessMessage(awarenessUpdate({ clientId: 3 })));
    expect(peer.sent).toHaveLength(2);

    // The window ends: the latest state held goes out as one frame, and opens the next window.
    vi.advanceTimersByTime(499);
    expect(peer.sent).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(peer.sent.map(awarenessEntries).at(-1)).toEqual([{ clientId: 1, clock: 3, state: { user: { name: 'client 1', color: '#3366CC' } } }]);
    expect(peer.sent).toHaveLength(3);

    await applyFrame(c, ws, buildAwarenessMessage(awarenessUpdate({ clientId: 1, clock: 4 })));
    expect(peer.sent).toHaveLength(3);
    vi.advanceTimersByTime(500);
    expect(peer.sent.map(awarenessClientIds)).toEqual([[1], [3], [1], [1]]);
    leaveCollab(collab.doc, peer);
    leaveCollab(collab.doc, other);
  });

  it('must not lose the cursor a burst of moves ends on, or a removal sent inside the window: both reach the peers when it ends', async () => {
    const { ctx: c, doc, ws, collab } = session();
    const peer = mockWebSocket();
    joinCollab(doc, peer);

    await applyFrame(c, ws, buildAwarenessMessage(awarenessUpdate({ clientId: 1, state: { cursor: 1 } })));
    await applyFrame(c, ws, buildAwarenessMessage(awarenessUpdate({ clientId: 1, clock: 2, state: { cursor: 2 } })));
    await applyFrame(c, ws, buildAwarenessMessage(awarenessUpdate({ clientId: 1, clock: 3, state: { cursor: 3 } })));
    vi.advanceTimersByTime(500);
    expect(peer.sent.map(awarenessEntries)).toEqual([
      [{ clientId: 1, clock: 1, state: { cursor: 1 } }],
      [{ clientId: 1, clock: 3, state: { cursor: 3 } }],
    ]);

    // The editor closes right after a cursor move: its removal arrives inside the window that move opened.
    await applyFrame(c, ws, buildAwarenessMessage(awarenessUpdate({ clientId: 1, clock: 4, state: null })));
    expect(peer.sent).toHaveLength(2);
    vi.advanceTimersByTime(500);
    expect(peer.sent.map(awarenessEntries).at(-1)).toEqual([{ clientId: 1, clock: 4, state: null }]);
    expect(collab.awarenessHolders.has(1)).toBe(false);
    leaveCollab(collab.doc, peer);
  });

  it('must not send what a socket held once it left: the peers get its removal alone', async () => {
    const { ctx: c, doc, ws, collab } = session();
    const peer = mockWebSocket();
    joinCollab(doc, peer);

    await applyFrame(c, ws, buildAwarenessMessage(awarenessUpdate({ clientId: 1 })));
    await applyFrame(c, ws, buildAwarenessMessage(awarenessUpdate({ clientId: 1, clock: 2 })));
    removeSocket(doc, ws);
    vi.advanceTimersByTime(600);

    // One past the last clock relayed, which every peer holds.
    expect(peer.sent.map(awarenessEntries)).toEqual([
      [{ clientId: 1, clock: 1, state: { user: { name: 'client 1', color: '#3366CC' } } }],
      [{ clientId: 1, clock: 2, state: null }],
    ]);
    leaveCollab(collab.doc, peer);
  });

  it('must not relay an awareness entry larger than the state cap', async () => {
    const { ctx: c, doc, ws, collab } = session();
    const peer = mockWebSocket();
    joinCollab(doc, peer);

    const bloated = { user: { name: 'client 1', color: '#3366CC' }, cursor: 'x'.repeat(resourceLimits.awareness.maxStateBytes) };
    await applyFrame(c, ws, buildAwarenessMessage(awarenessUpdate({ clientId: 1, state: bloated })));
    expect(peer.sent).toEqual([]);

    await applyFrame(c, ws, buildAwarenessMessage(awarenessUpdate({ clientId: 1, clock: 2 }, { clientId: 2, state: bloated })));
    expect(peer.sent.map(awarenessClientIds)).toEqual([[1]]);
    leaveCollab(collab.doc, peer);
  });

  it('reaches its sender as well as its peers, so an editor alone on its document keeps receiving frames', async () => {
    const { ctx: c, doc, ws, collab } = session();
    // y-websocket closes a socket that received nothing for 30 s: an editor alone receives only its own presence.
    const own = buildAwarenessMessage(awarenessUpdate({ clientId: 1 }));
    await applyFrame(c, ws, own);
    expect(ws.sent).toEqual([own]);

    const peer = mockWebSocket();
    joinCollab(doc, peer);
    vi.advanceTimersByTime(600);
    const renewed = buildAwarenessMessage(awarenessUpdate({ clientId: 1, clock: 2 }));
    await applyFrame(c, ws, renewed);
    expect(ws.sent).toEqual([own, renewed]);
    expect(peer.sent).toEqual([renewed]);
    leaveCollab(collab.doc, peer);
  });

  it('must not relay presence from a socket outside the session', async () => {
    const { ctx: c, doc, ws, collab } = session();
    const peer = mockWebSocket();
    joinCollab(doc, peer);

    // An authorized socket of a session that ended holds no client in this session.
    await applyFrame(c, mockWebSocket(), buildAwarenessMessage(awarenessUpdate({ clientId: 4 })));
    expect(peer.sent).toHaveLength(0);

    // Positive control: an open authorized socket of the session reaches the peer.
    await applyFrame(c, ws, buildAwarenessMessage(awarenessUpdate({ clientId: 3 })));
    expect(peer.sent).toHaveLength(1);
    leaveCollab(collab.doc, peer);
  });

  it('must not relay a presence entry whose colour is not a hex colour', async () => {
    const { ctx: c, doc, ws, collab } = session();
    const peer = mockWebSocket();
    joinCollab(doc, peer);

    // Peers' editors put the colour in a style attribute: this value covers their page and loads the attacker's image.
    const cover = '#000;position:fixed;inset:0;z-index:2147483647;background:url(https://evil.example/c4.png) center/cover;x:';
    const update = awarenessUpdate(
      { clientId: 1, state: { user: { name: 'Alice (admin)', color: cover }, cursor: null } },
      { clientId: 2, state: { user: { name: 'x'.repeat(10 * 1024), color: '#3366CC' } } },
      { clientId: 3 },
    );
    await applyFrame(c, ws, buildAwarenessMessage(update));

    expect(peer.sent.map(awarenessEntries)).toEqual([[{ clientId: 3, clock: 1, state: { user: { name: 'client 3', color: '#3366CC' } } }]]);
    expect([...collab.awarenessHolders.keys()]).toEqual([3]);
    leaveCollab(collab.doc, peer);
  });
});

/** A socket joined to the session under its own user. */
function joined(doc: YjsDocRef, userId: string) {
  const ws = mockWebSocket();
  joinCollab(doc, ws);
  return { ws, ctx: mockSocketContext({ userId, doc }) };
}

describe('applyFrame: awareness ownership', () => {
  it("must not relay a presence state for another user's client", async () => {
    const { doc, collab } = session();
    const peer = joined(doc, 'user-peer');
    const victim = joined(doc, 'user-victim');
    const attacker = joined(doc, 'user-attacker');

    await applyFrame(victim.ctx, victim.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 10 })));
    expect(peer.ws.sent.map(awarenessClientIds)).toEqual([[10]]);

    // A newer clock would win at every peer: a fake cursor under the victim's name, or its removal.
    await applyFrame(attacker.ctx, attacker.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 10, clock: 99, state: null })));
    expect(peer.ws.sent).toHaveLength(1);

    // Positive control: the attacker's own client is relayed.
    vi.advanceTimersByTime(600);
    await applyFrame(attacker.ctx, attacker.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 20 })));
    expect(peer.ws.sent.map(awarenessClientIds)).toEqual([[10], [20]]);
    for (const ws of [peer.ws, victim.ws, attacker.ws]) leaveCollab(collab.doc, ws);
  });

  it("drops another user's entry from a frame and relays the sender's own", async () => {
    const { doc, collab } = session();
    const peer = joined(doc, 'user-peer');
    const other = joined(doc, 'user-other');
    const sender = joined(doc, 'user-sender');
    await applyFrame(other.ctx, other.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 30 })));

    await applyFrame(sender.ctx, sender.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 40 }, { clientId: 30, clock: 5 })));
    expect(peer.ws.sent.map(awarenessClientIds)).toEqual([[30], [40]]);
    // The sender gets back what its peers get: its own entry alone.
    expect(sender.ws.sent.map(awarenessClientIds)).toEqual([[30], [40]]);
    for (const ws of [peer.ws, other.ws, sender.ws]) leaveCollab(collab.doc, ws);
  });

  it("opens no window for a frame of another user's clients alone, and holds none of them: the sender's own presence is not delayed by it", async () => {
    const { doc, collab } = session();
    const peer = joined(doc, 'user-peer');
    const other = joined(doc, 'user-other');
    const sender = joined(doc, 'user-sender');
    await applyFrame(other.ctx, other.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 30 })));

    // y-websocket re-sends the change it applied; the sender's own presence right after goes out at once.
    await applyFrame(sender.ctx, sender.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 30 })));
    await applyFrame(sender.ctx, sender.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 40 })));
    expect(peer.ws.sent.map(awarenessClientIds)).toEqual([[30], [40]]);

    // Inside the sender's window too: the frame sent when the window ends carries the sender's client alone.
    await applyFrame(sender.ctx, sender.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 30, clock: 9, state: null })));
    await applyFrame(sender.ctx, sender.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 40, clock: 2 })));
    vi.advanceTimersByTime(500);
    expect(peer.ws.sent.map(awarenessClientIds)).toEqual([[30], [40], [40]]);
    for (const ws of [peer.ws, other.ws, sender.ws]) leaveCollab(collab.doc, ws);
  });

  it("must not return another user's client to the sender: a frame of it alone reaches no socket, the sender's included", async () => {
    const { doc, collab } = session();
    const victim = joined(doc, 'user-victim');
    const attacker = joined(doc, 'user-attacker');
    await applyFrame(victim.ctx, victim.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 10 })));

    await applyFrame(attacker.ctx, attacker.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 10, clock: 99, state: null })));
    expect(attacker.ws.sent.map(awarenessClientIds)).toEqual([[10]]);
    expect(victim.ws.sent.map(awarenessClientIds)).toEqual([[10]]);
    expect(attacker.ws.closed).toBeNull();

    // Positive control: the attacker's own client comes back to it and reaches the victim.
    vi.advanceTimersByTime(600);
    await applyFrame(attacker.ctx, attacker.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 20 })));
    expect(attacker.ws.sent.map(awarenessClientIds)).toEqual([[10], [20]]);
    expect(victim.ws.sent.map(awarenessClientIds)).toEqual([[10], [20]]);
    for (const ws of [victim.ws, attacker.ws]) leaveCollab(collab.doc, ws);
  });

  it("must not move a client to its user's other tab via the entry that tab echoes: the tab's leave keeps the cursor", async () => {
    const { doc, collab } = session();
    const peer = joined(doc, 'user-peer');
    const first = joined(doc, 'user-a');
    const second = joined(doc, 'user-a');
    await applyFrame(first.ctx, first.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 50 })));

    // y-websocket re-sends the entry it applied, at the clock it received.
    await applyFrame(second.ctx, second.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 50 })));
    expect(peer.ws.sent.map(awarenessClientIds)).toEqual([[50]]);
    expect(collab.awarenessHolders.get(50)?.ws).toBe(first.ws);

    removeSocket(doc, second.ws);
    expect(peer.ws.sent).toHaveLength(1);
    for (const ws of [peer.ws, first.ws]) leaveCollab(collab.doc, ws);
  });

  it("lets a user's new socket take over its client at a higher clock, and frees a client whose socket left", async () => {
    const { doc, collab } = session();
    const peer = joined(doc, 'user-peer');
    const first = joined(doc, 'user-a');
    await applyFrame(first.ctx, first.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 50 })));

    // A reconnect of the same user renews the client at a later clock before the old socket's close is processed.
    const reconnect = joined(doc, 'user-a');
    await applyFrame(reconnect.ctx, reconnect.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 50, clock: 2 })));
    expect(peer.ws.sent.map(awarenessClientIds)).toEqual([[50], [50]]);

    leaveCollab(collab.doc, reconnect.ws);
    const later = joined(doc, 'user-b');
    await applyFrame(later.ctx, later.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 50, clock: 3 })));
    expect(peer.ws.sent).toHaveLength(3);
    for (const ws of [peer.ws, first.ws, later.ws]) leaveCollab(collab.doc, ws);
  });

  const heldBy = (collab: ReturnType<typeof session>['collab'], ws: unknown) =>
    [...collab.awarenessHolders].filter(([, holder]) => holder.ws === ws).map(([clientId]) => clientId);

  it('must not grow the session via a frame announcing thousands of clients', async () => {
    const { doc, collab } = session();
    const peer = joined(doc, 'user-peer');
    const attacker = joined(doc, 'user-attacker');
    const many = Array.from({ length: 10_000 }, (_, i) => ({ clientId: 1_000 + i, state: {} }));

    await applyFrame(attacker.ctx, attacker.ws, buildAwarenessMessage(awarenessUpdate(...many)));

    // Dropped whole, undecoded: nothing held, nothing relayed.
    expect(collab.awarenessHolders.size).toBe(0);
    expect(peer.ws.sent).toHaveLength(0);
    // Positive control: the socket's next frame, its own client alone, is relayed.
    vi.advanceTimersByTime(600);
    await applyFrame(attacker.ctx, attacker.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 7 })));
    expect(peer.ws.sent.map(awarenessClientIds)).toEqual([[7]]);
    for (const ws of [peer.ws, attacker.ws]) leaveCollab(collab.doc, ws);
  });

  it('must not let one socket hold more than four awareness clients, nor close it for more: the fifth reaches no peer', async () => {
    const { doc, collab } = session();
    const peer = joined(doc, 'user-peer');
    const editor = joined(doc, 'user-editor');

    // y-websocket re-sends every client it sees: an editor that saw a flood of clients come and go echoes past the cap.
    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(600);
      await applyFrame(editor.ctx, editor.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 2_000 + i })));
    }

    expect(editor.ws.closed).toBeNull();
    expect(heldBy(collab, editor.ws)).toEqual([2000, 2001, 2002, 2003]);
    expect(peer.ws.sent.map(awarenessClientIds)).toEqual([[2000], [2001], [2002], [2003]]);
    expect(editor.ws.sent.map(awarenessClientIds)).toEqual([[2000], [2001], [2002], [2003]]);

    // Positive control: a client the socket holds still moves.
    vi.advanceTimersByTime(600);
    await applyFrame(editor.ctx, editor.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 2_000, clock: 2 })));
    expect(peer.ws.sent.map(awarenessClientIds).at(-1)).toEqual([2000]);
    leaveCollab(collab.doc, editor.ws);
    expect(collab.awarenessHolders.size).toBe(0);
    leaveCollab(collab.doc, peer.ws);
  });

  it('drops a fifth awareness client that waited in the window when the window ends, and keeps its socket open', async () => {
    const { doc, collab } = session();
    const peer = joined(doc, 'user-peer');
    const editor = joined(doc, 'user-editor');

    for (let i = 0; i < 5; i++) await applyFrame(editor.ctx, editor.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 2_000 + i })));
    vi.advanceTimersByTime(500);

    expect(editor.ws.closed).toBeNull();
    // The first went out at once; the window ends with the three the cap leaves room for.
    expect(peer.ws.sent.map(awarenessClientIds)).toEqual([[2000], [2001, 2002, 2003]]);
    for (const ws of [peer.ws, editor.ws]) leaveCollab(collab.doc, ws);
  });

  it('never closes a socket for the changes y-websocket re-sends: removals take no client (positive control)', async () => {
    const { doc, collab } = session();
    const peer = joined(doc, 'user-peer');
    const editor = joined(doc, 'user-editor');
    await applyFrame(editor.ctx, editor.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 60 })));

    // The editor's y-websocket times out ten clients whose socket left, and re-sends their removal.
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(600);
      const removal = awarenessUpdate({ clientId: 3_000 + i, clock: 2, state: null });
      await applyFrame(editor.ctx, editor.ws, buildAwarenessMessage(removal));
    }
    expect(editor.ws.closed).toBeNull();
    expect(heldBy(collab, editor.ws)).toEqual([60]);
    expect(peer.ws.sent).toHaveLength(11);

    // Five more sockets of the same user, whose clients the editor re-sends: the editor keeps its own and stays open.
    const tabs = Array.from({ length: 5 }, () => joined(doc, 'user-editor'));
    for (const [i, tab] of tabs.entries()) {
      await applyFrame(tab.ctx, tab.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 70 + i })));
      vi.advanceTimersByTime(600);
      await applyFrame(editor.ctx, editor.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 70 + i, clock: 2 })));
    }
    expect(editor.ws.closed).toBeNull();
    expect(heldBy(collab, editor.ws)).toContain(60);

    // The editor's own removal frees its client.
    vi.advanceTimersByTime(600);
    const own = awarenessUpdate({ clientId: 60, clock: 3, state: null });
    await applyFrame(editor.ctx, editor.ws, buildAwarenessMessage(own));
    expect(collab.awarenessHolders.has(60)).toBe(false);
    for (const ws of [peer.ws, editor.ws, ...tabs.map((tab) => tab.ws)]) leaveCollab(collab.doc, ws);
  });

  it('must not relay an awareness frame no decoder accepts, and closes its sender with 4400', async () => {
    const { doc, collab } = session();
    const peer = joined(doc, 'user-peer');
    const sender = joined(doc, 'user-sender');

    await applyFrame(sender.ctx, sender.ws, buildAwarenessMessage(new Uint8Array([5, 1])));
    expect(peer.ws.sent).toHaveLength(0);
    expect(sender.ws.closed).toEqual({ code: 4400, reason: 'Malformed awareness' });
    for (const ws of [peer.ws, sender.ws]) leaveCollab(collab.doc, ws);
  });
});

describe('removeSocket: presence', () => {
  /** Announces presence entries from a socket, past the rate limit. */
  async function announce(socket: ReturnType<typeof joined>, ...entries: Parameters<typeof awarenessUpdate>) {
    vi.advanceTimersByTime(600);
    await applyFrame(socket.ctx, socket.ws, buildAwarenessMessage(awarenessUpdate(...entries)));
  }

  it('removes the clients a leaving socket held from the sockets that stay, one clock past the last relayed', async () => {
    const { doc, collab } = session();
    const peer = joined(doc, 'user-peer');
    const editor = joined(doc, 'user-editor');
    await announce(editor, { clientId: 10, clock: 1 }, { clientId: 11, clock: 4 });
    await announce(editor, { clientId: 10, clock: 6 });
    const before = editor.ws.sent.length;

    removeSocket(doc, editor.ws);

    expect(awarenessEntries(peer.ws.sent.at(-1)!)).toEqual([
      { clientId: 10, clock: 7, state: null },
      { clientId: 11, clock: 5, state: null },
    ]);
    expect(editor.ws.sent).toHaveLength(before);
    expect(collab.awarenessHolders.size).toBe(0);
    leaveCollab(collab.doc, peer.ws);
  });

  it('must not count a clock its peers never received: a frame the rate limit dropped leaves the last relayed one', async () => {
    const { doc, collab } = session();
    const peer = joined(doc, 'user-peer');
    const editor = joined(doc, 'user-editor');
    await announce(editor, { clientId: 20, clock: 1 });
    await applyFrame(editor.ctx, editor.ws, buildAwarenessMessage(awarenessUpdate({ clientId: 20, clock: 9 })));
    expect(peer.ws.sent).toHaveLength(1);

    removeSocket(doc, editor.ws);
    expect(awarenessEntries(peer.ws.sent.at(-1)!)).toEqual([{ clientId: 20, clock: 2, state: null }]);
    leaveCollab(collab.doc, peer.ws);
  });

  it('must not remove a client another socket of its user took over', async () => {
    const { doc, collab } = session();
    const peer = joined(doc, 'user-peer');
    const first = joined(doc, 'user-a');
    await announce(first, { clientId: 50, clock: 1 });
    // A reconnect of the same user takes its client over before the old socket's close is processed.
    const reconnect = joined(doc, 'user-a');
    await announce(reconnect, { clientId: 50, clock: 2 });
    const before = peer.ws.sent.length;

    removeSocket(doc, first.ws);
    expect(peer.ws.sent).toHaveLength(before);

    // Positive control: the reconnect now holds client 50 and removes it when it leaves.
    removeSocket(doc, reconnect.ws);
    expect(awarenessEntries(peer.ws.sent.at(-1)!)).toEqual([{ clientId: 50, clock: 3, state: null }]);
    leaveCollab(collab.doc, peer.ws);
  });

  it('sends nothing for a socket that held no client, one that removed its own, or the last socket of the session', async () => {
    const { doc, ws, collab } = session();
    const peer = joined(doc, 'user-peer');
    const silent = joined(doc, 'user-silent');
    const removed = joined(doc, 'user-removed');
    await announce(removed, { clientId: 30, clock: 1 });
    await announce(removed, { clientId: 30, clock: 2, state: null });
    const before = peer.ws.sent.length;

    removeSocket(doc, silent.ws);
    removeSocket(doc, removed.ws);
    removeSocket(doc, ws);
    expect(peer.ws.sent).toHaveLength(before);

    // The last socket leaves to no one, and its session waits out the grace period.
    await announce(peer, { clientId: 40, clock: 1 });
    const sent = peer.ws.sent.length;
    removeSocket(doc, peer.ws);
    expect(peer.ws.sent).toHaveLength(sent);
    expect(collab.finishTimer).toBeDefined();
  });

  it('must not reach a newer session of the document from a socket of one that ended', async () => {
    const { doc, collab } = session();
    const editor = joined(doc, 'user-editor');
    await announce(editor, { clientId: 60, clock: 1 });
    endCollab(collab);
    const next = session({ entityId: doc.entityId });

    removeSocket(doc, editor.ws);
    expect(next.ws.sent).toEqual([]);
  });
});

describe('compaction', () => {
  it('runs once after the debounce, names the editors newest first, and deletes exactly the rows it read', async () => {
    const { ctx: c, doc, key, ws } = seededSession();
    const editor2 = mockSocketContext({ userId: 'user-2', doc });
    await applyFrame(c, ws, buildSyncUpdate(mapUpdate('a', 1)));
    vi.advanceTimersByTime(2000);
    await applyFrame(editor2, ws, buildSyncUpdate(mapUpdate('b', 2)));
    vi.advanceTimersByTime(2000);
    expect(postMaterialize).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1000);

    expect(postMaterialize).toHaveBeenCalledTimes(1);
    // Posted by the system in the document's tenant: no joiner's context rides along.
    expect(postMaterialize).toHaveBeenCalledWith(doc, ['user-2', 'user-1'], '[]', [], expect.any(String));
    const [, merged, ids] = storage.foldLog.mock.calls[0] as [never, Uint8Array, number[]];
    expect(readMap(merged)).toEqual({ a: 1, b: 2 });
    expect(ids).toHaveLength(2);
    expect(storage.logs.get(key)).toHaveLength(0);
  });

  let keystroke = 0;
  /** One update a second from the session's socket for `seconds` seconds: each restarts the debounce. */
  async function typeFor(seconds: number, { ctx: c, ws }: ReturnType<typeof seededSession>) {
    for (let i = 0; i < seconds; i++) {
      await applyFrame(c, ws, buildSyncUpdate(mapUpdate(`key-${++keystroke}`, i)));
      await vi.advanceTimersByTimeAsync(1000);
    }
  }

  it('compacts a lone update after the three-second debounce', async () => {
    const { ctx: c, ws } = seededSession();
    await applyFrame(c, ws, buildSyncUpdate(mapUpdate('a', 1)));
    await vi.advanceTimersByTimeAsync(2999);
    expect(postMaterialize).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(postMaterialize).toHaveBeenCalledTimes(1);
  });

  it('must not let continuous typing hold compaction off: it runs ten seconds after the first update, and ten seconds later again', async () => {
    const opened = seededSession();
    for (let second = 1; second <= 20; second++) {
      await typeFor(1, opened);
      expect(postMaterialize).toHaveBeenCalledTimes(Math.floor(second / 10));
    }
    expect(storage.foldLog.mock.calls.map(([, , ids]) => (ids as number[]).length)).toEqual([10, 10]);
  });

  it('gives the next burst a deadline of its own after a run, whatever its outcome', async () => {
    const opened = seededSession();
    vi.mocked(postMaterialize).mockResolvedValueOnce('retry');
    await typeFor(10, opened);
    expect(postMaterialize).toHaveBeenCalledTimes(1);
    expect(opened.collab.compactDueAt).toBeUndefined();

    // 20 s of quiet ends inside the retry's first wait, which the burst's first update replaces.
    await vi.advanceTimersByTimeAsync(20_000);
    await typeFor(9, opened);
    expect(postMaterialize).toHaveBeenCalledTimes(1);
    await typeFor(1, opened);
    expect(postMaterialize).toHaveBeenCalledTimes(2);
  });

  it("must not post a retry beside the window of a later edit: the edit takes the retry's place, and once written nothing is retried", async () => {
    const opened = seededSession();
    vi.mocked(postMaterialize).mockResolvedValueOnce('retry');
    await typeFor(10, opened);
    expect(postMaterialize).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(25_000);
    await typeFor(1, opened);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(postMaterialize).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(postMaterialize).toHaveBeenCalledTimes(2);
  });

  it('must not queue runs back to back behind a slow one: updates logged during a run wait for a deadline of their own', async () => {
    const opened = seededSession();
    const gate = deferred();
    vi.mocked(postMaterialize).mockImplementationOnce(async () => {
      await gate.promise;
      return 'ok';
    });
    await typeFor(10, opened);
    expect(postMaterialize).toHaveBeenCalledTimes(1);

    // The backend holds the first write for nine seconds while typing goes on.
    await typeFor(9, opened);
    gate.release();
    await flushMicrotasks();
    expect(postMaterialize).toHaveBeenCalledTimes(1);
    await typeFor(1, opened);
    expect(postMaterialize).toHaveBeenCalledTimes(2);
  });

  it('must not leave a compaction timer or deadline on a session that ended', async () => {
    const { ctx: c, ws, collab } = seededSession();
    await applyFrame(c, ws, buildSyncUpdate(mapUpdate('a', 1)));
    expect(collab.compactDueAt).toBeDefined();

    endCollab(collab);
    expect(collab.compactTimer).toBeUndefined();
    expect(collab.compactDueAt).toBeUndefined();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(postMaterialize).not.toHaveBeenCalled();
  });

  it('an update appended during an in-flight materialize survives compaction', async () => {
    const { ctx: c, key, ws, collab } = seededSession();
    await applyFrame(c, ws, buildSyncUpdate(mapUpdate('a', 1)));

    const gate = deferred();
    vi.mocked(postMaterialize).mockImplementationOnce(async () => {
      await gate.promise;
      return 'ok';
    });
    const compaction = runCompaction(collab);
    await flushMicrotasks();
    await applyFrame(c, ws, buildSyncUpdate(mapUpdate('late', true)));
    gate.release();
    expect(await compaction).toBe('ok');

    const remaining = storage.logs.get(key)!;
    expect(remaining).toHaveLength(1);
    expect(readMap(remaining[0].payload)).toEqual({ late: true });
    expect(readMap(storage.bases.get(key)!)).toEqual({ a: 1 });
  });

  it('a thrown storage error counts as retry, so the compaction timer never sees a rejection', async () => {
    const { collab } = session();
    storage.findDocument.mockRejectedValueOnce(new Error('db down'));
    expect(await runCompaction(collab)).toBe('retry');
  });

  it('a compaction that finds the document retired writes nothing and ends the session with 1013', async () => {
    const { ctx: c, doc, key, ws, collab } = seededSession();
    await applyFrame(c, ws, buildSyncStep1(Y.encodeStateVector(new Y.Doc())));
    await applyFrame(c, ws, buildSyncStep2(mapUpdate('a', 1)));
    // The entity was deleted before the window closed, and its retirement took the document row and its log.
    storage.bases.delete(key);
    storage.seedIds.delete(key);
    storage.logs.delete(key);

    await vi.advanceTimersByTimeAsync(3000);

    expect(postMaterialize).not.toHaveBeenCalled();
    expect(storage.foldLog).not.toHaveBeenCalled();
    expect(ws.closed).toEqual({ code: 1013, reason: 'Document retired' });
    expect(getCollab(doc)).toBeUndefined();
    expect(collab.compactTimer).toBeUndefined();
  });
});

describe('catch-up: log rows the session has not relayed', () => {
  const step1 = () => buildSyncStep1(Y.encodeStateVector(new Y.Doc()));
  /** The `data` maps of the sync updates a socket received. */
  const relayedTo = (ws: { sent: Uint8Array[] }) =>
    ws.sent.filter((frame) => frame[0] === 0 && frame[1] === 2).map((frame) => readMap(decodeSyncStep2(frame)));
  /** An outside write as the backend logs it: a row with no sender, appended with no relay involved. */
  async function outsideWrite(doc: YjsDocRef, key: string, value: number) {
    const appended = await storage.appendUpdate(doc, null, mapUpdate('outside', value));
    if (appended.status !== 'appended') throw new Error('not appended');
    expect(storage.logs.get(key)?.at(-1)?.userId).toBeNull();
    return appended.id;
  }
  /** A session whose two sockets both completed their handshake, with what they received so far cleared. */
  async function openSession() {
    const opened = seededSession();
    const peer = mockWebSocket();
    joinCollab(opened.doc, peer);
    const peerCtx = mockSocketContext({ doc: opened.doc });
    for (const [c, ws] of [
      [opened.ctx, opened.ws],
      [peerCtx, peer],
    ] as const) {
      await applyFrame(c, ws, step1());
      await applyFrame(c, ws, buildSyncStep2());
    }
    opened.ws.sent.length = 0;
    peer.sent.length = 0;
    return { ...opened, peer };
  }

  it('relays a row a notice announces to every socket of the session, once, and schedules compaction', async () => {
    const { doc, key, ws, peer, collab } = await openSession();
    const logId = await outsideWrite(doc, key, 1);

    onLogNotice({ ...doc, logIds: [logId] });
    await flushMicrotasks();

    expect(relayedTo(ws)).toEqual([{ outside: 1 }]);
    expect(relayedTo(peer)).toEqual([{ outside: 1 }]);
    expect(collab.compactTimer).toBeDefined();

    storage.findLog.mockClear();
    onLogNotice({ ...doc, logIds: [logId] });
    await flushMicrotasks();
    expect(storage.findLog).not.toHaveBeenCalled();
    expect(relayedTo(ws)).toHaveLength(1);
    leaveCollab(doc, peer);
  });

  it('must not read for a session whose sockets have not handshaken', async () => {
    const { doc, key, ws } = session();
    const logId = await outsideWrite(doc, key, 1);

    onLogNotice({ ...doc, logIds: [logId] });
    await flushMicrotasks();

    expect(storage.findLog).not.toHaveBeenCalled();
    expect(ws.sent).toEqual([]);
    // Positive control: the handshake answers with the row.
    await applyFrame(mockSocketContext({ doc }), ws, step1());
    expect(readMap(decodeSyncStep2(ws.sent[2]))).toEqual({ outside: 1 });
  });

  it('must not leave a push over HTTP to a document with no session here for the sweep: it is written once its notices settle', async () => {
    const doc = mockDocRef({ entityId: `entity-${++counter}` });
    const key = storageKey(doc);
    storage.bases.set(key, new Uint8Array());
    const pushed = await storage.appendUpdate(doc, 'user-1', mapUpdate('pushed', 1));
    if (pushed.status !== 'appended') throw new Error('not appended');

    // A notice carries keys only: the session takes the organization from the document row.
    onLogNotice({ entityType: doc.entityType, entityId: doc.entityId, tenantId: doc.tenantId, logIds: [pushed.id] });
    await flushMicrotasks();
    expect(getCollab(doc)?.sockets.size).toBe(0);
    expect(postMaterialize).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(resourceLimits.compaction.debounceMs);
    await flushMicrotasks();
    expect(postMaterialize).toHaveBeenCalledWith(doc, ['user-1'], '[]', [], expect.any(String));
    expect(storage.logs.get(key)).toEqual([]);
    expect(getCollab(doc)).toBeUndefined();
  });

  it("must not relay a socket's own update back through its notice, even one that arrives before the append returns", async () => {
    const { ctx: c, doc, key, ws, peer } = await openSession();
    const gate = deferred();
    let logged: number | undefined;
    storage.appendUpdate.mockImplementationOnce(async (_doc, userId, payload, _seedId, _maxHeldBytes, onLogged) => {
      const list = storage.logs.get(key) ?? [];
      logged = 5000 + list.length;
      list.push({ id: logged, payload, userId, createdAt: new Date().toISOString() });
      storage.logs.set(key, list);
      // Counted before the commit: the notice may come first.
      onLogged?.(logged);
      await gate.promise;
      return { status: 'appended' as const, id: logged };
    });

    const done = applyFrame(c, ws, buildSyncUpdate(mapUpdate('mine', 1)));
    await flushMicrotasks();
    onLogNotice({ ...doc, logIds: [logged!] });
    await flushMicrotasks();
    gate.release();
    await done;

    expect(storage.findLog).not.toHaveBeenCalled();
    expect(relayedTo(ws)).toEqual([]);
    expect(relayedTo(peer)).toEqual([{ mine: 1 }]);
    expect(ws.sent).toEqual([savedFrame]);
    leaveCollab(doc, peer);
  });

  it('catches up a batched notice whose newest row it relayed already, for an older row that committed after it', async () => {
    const { doc, key, ws, peer, collab } = await openSession();
    const older = await outsideWrite(doc, key, 1);
    const newer = await outsideWrite(doc, key, 2);
    // An earlier read relayed the newer row while the older one was still uncommitted.
    collab.seen.add(newer);

    onLogNotice({ ...doc, logIds: [older, newer] });
    await flushMicrotasks();

    expect(storage.findLog).toHaveBeenCalledTimes(1);
    expect(relayedTo(ws)).toEqual([{ outside: 1 }]);
    expect(relayedTo(peer)).toEqual([{ outside: 1 }]);
    leaveCollab(doc, peer);
  });

  it('must not read for a batched notice of its own appends: each row was counted seen before it committed', async () => {
    const { ctx: c, doc, ws, peer } = await openSession();
    await applyFrame(c, ws, buildSyncUpdate(mapUpdate('one', 1)));
    await applyFrame(c, ws, buildSyncUpdate(mapUpdate('two', 2)));
    const ids = [...getCollab(doc)!.seen];

    onLogNotice({ ...doc, logIds: ids });
    await flushMicrotasks();

    expect(ids).toHaveLength(2);
    expect(storage.findLog).not.toHaveBeenCalled();
    expect(relayedTo(peer)).toEqual([{ one: 1 }, { two: 2 }]);
    leaveCollab(doc, peer);
  });

  it('ends the session with 1013 at a retired notice, deleting nothing: the reconnect is told the entity is gone', async () => {
    const { ctx: c, doc, key, ws, peer } = await openSession();
    await applyFrame(c, ws, buildSyncUpdate(mapUpdate('k', 1)));

    onLogNotice({ ...doc, retired: true });

    expect(ws.closed).toEqual({ code: 1013, reason: 'Document retired' });
    expect(peer.closed).toEqual({ code: 1013, reason: 'Document retired' });
    expect(getCollab(doc)).toBeUndefined();
    expect(storage.retireDocument).not.toHaveBeenCalled();
    expect(storage.logs.get(key)).toHaveLength(1);
  });

  it('catches up a missed notice at the next handshake: the other sockets get the row, the handshaking one its answer', async () => {
    const { doc, key, ws, peer } = await openSession();
    await outsideWrite(doc, key, 2);

    const joiner = mockWebSocket();
    joinCollab(doc, joiner);
    await applyFrame(mockSocketContext({ doc }), joiner, step1());

    expect(relayedTo(ws)).toEqual([{ outside: 2 }]);
    expect(relayedTo(peer)).toEqual([{ outside: 2 }]);
    expect(relayedTo(joiner)).toEqual([]);
    expect(readMap(decodeSyncStep2(joiner.sent[2]))).toEqual({ outside: 2 });
    for (const socket of [peer, joiner]) leaveCollab(doc, socket);
  });

  it('catches up a missed notice at the active stamp, a minute later at most', async () => {
    const { doc, key, ws, peer } = await openSession();
    await outsideWrite(doc, key, 3);

    await vi.advanceTimersByTimeAsync(59_000);
    expect(relayedTo(ws)).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);

    expect(relayedTo(ws)).toEqual([{ outside: 3 }]);
    expect(relayedTo(peer)).toEqual([{ outside: 3 }]);
    leaveCollab(doc, peer);
  });

  it('relays a missed row before compaction folds it, and forgets the rows it folded', async () => {
    const { ctx: c, doc, key, ws, peer, collab } = await openSession();
    await applyFrame(c, ws, buildSyncUpdate(mapUpdate('typed', 1)));
    await outsideWrite(doc, key, 4);
    const gate = deferred();
    gates.set('foldLog', gate.promise);

    const compaction = runCompaction(collab);
    await flushMicrotasks();
    expect(relayedTo(ws)).toEqual([{ outside: 4 }]);
    expect(relayedTo(peer)).toEqual([{ typed: 1 }, { outside: 4 }]);
    gate.release();
    expect(await compaction).toBe('ok');

    // A mixed window: posted, credited to the client, naming the outside write.
    const [, editors, , outsideWriteIds] = vi.mocked(postMaterialize).mock.calls[0];
    expect(editors).toEqual([c.userId]);
    expect(outsideWriteIds).toHaveLength(1);
    expect(storage.logs.get(key)).toEqual([]);
    expect(collab.seen.size).toBe(0);
    leaveCollab(doc, peer);
  });

  it('must not read once per notice in a burst: one read runs and one waits for the rest', async () => {
    const { doc, key, ws, peer } = await openSession();
    const gate = deferred();
    gates.set('findLog', gate.promise);
    const ids: number[] = [];
    for (let i = 0; i < 5; i++) ids.push(await outsideWrite(doc, key, i));

    onLogNotice({ ...doc, logIds: [ids[0]] });
    await flushMicrotasks();
    const runs = ids.slice(1).map((logId) => {
      onLogNotice({ ...doc, logIds: [logId] });
      return catchUp(getCollab(doc)!);
    });
    await flushMicrotasks();
    expect(storage.findLog).toHaveBeenCalledTimes(1);
    gates.delete('findLog');
    gate.release();
    await Promise.all(runs);

    expect(storage.findLog).toHaveBeenCalledTimes(2);
    expect(relayedTo(ws)).toEqual([0, 1, 2, 3, 4].map((value) => ({ outside: value })));
    leaveCollab(doc, peer);
  });

  it('catches every session up after the listener reconnects, and ends one whose document is gone', async () => {
    const first = await openSession();
    const second = await openSession();
    await outsideWrite(first.doc, first.key, 5);
    await outsideWrite(second.doc, second.key, 6);
    // Deleted while no notice could arrive: the retirement took its rows.
    const gone = await openSession();
    storage.bases.delete(gone.key);
    storage.logs.delete(gone.key);

    catchUpEverySession();
    await flushMicrotasks();

    expect(relayedTo(first.ws)).toEqual([{ outside: 5 }]);
    expect(relayedTo(second.peer)).toEqual([{ outside: 6 }]);
    expect(gone.ws.closed).toEqual({ code: 1013, reason: 'Document retired' });
    expect(getCollab(gone.doc)).toBeUndefined();
    for (const opened of [first, second]) leaveCollab(opened.doc, opened.peer);
  });
});

/** lib0 varUint8Array framing for a raw Step2/Update payload. */
function encodeVarUint8Array(payload: Uint8Array): number[] {
  const len: number[] = [];
  let n = payload.length;
  while (n >= 0x80) {
    len.push((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  len.push(n);
  return [...len, ...payload];
}
