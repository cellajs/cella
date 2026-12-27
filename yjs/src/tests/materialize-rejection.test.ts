// review:unreviewed

import { yjsMessageTypes, yjsRejections } from 'shared/documents/yjs-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  buildSyncStep1,
  decodeRejection,
  fakeStorage,
  frameTypes,
  type MockWebSocket,
  mapUpdate,
  mockDocKey,
  mockSocketContext,
  mockWebSocket,
  readMap,
  storageKey,
} from './helpers';

// Real compaction, materialize, cleanup and sweep over in-memory storage; the backend responds through a stubbed fetch.
const storage = fakeStorage();
vi.mock('../data/storage', () => storage);

const { getCollab, joinCollab, leaveCollab } = await import('../collab/sessions');
const { applyFrame, runCompaction } = await import('../collab/relay');
const { materializeOrphanedLogs } = await import('../collab/orphaned-logs');

const grace = 5 * 60 * 1000;
const fetchMock = vi.fn();

let counter = 0;
async function sessionWithEdits() {
  const ctx = mockDocKey({ entityId: `rejection-${++counter}` });
  const key = storageKey(ctx);
  storage.bases.set(key, mapUpdate('seed', true));
  await storage.appendUpdate(ctx, 'user-1', mapUpdate('a', 1));
  // The last editor lost access mid-session: the backend rejects the write credited to them.
  await storage.appendUpdate(ctx, 'user-2', mapUpdate('b', 2));
  const ws = mockWebSocket();
  const collab = joinCollab(ctx, ws);
  return { ctx, key, ws, collab };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  vi.clearAllMocks();
  storage.bases.clear();
  storage.logs.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a rejected materialize keeps the edits', () => {
  it('must not lose edits via a materialize rejected for access (403) in a window and at cleanup: the sweep writes them later', async () => {
    const { ctx, key, ws, collab } = await sessionWithEdits();
    fetchMock.mockResolvedValue({ ok: false, status: 403 });
    expect(await runCompaction(collab)).toBe('retry');

    leaveCollab(ctx, ws);
    await vi.advanceTimersByTimeAsync(grace);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(storage.retireDocument).not.toHaveBeenCalled();
    expect(readMap(storage.bases.get(key)!)).toEqual({ seed: true });
    expect(storage.logs.get(key)).toHaveLength(2);
    // Cleanup does not retry: the session goes, and the rows wait for the next session or the sweep.
    expect(getCollab(ctx)).toBeUndefined();
    await vi.advanceTimersByTimeAsync(grace);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Positive control: once the backend accepts, the sweep writes the edits and the row stays.
    fetchMock.mockResolvedValue({ ok: true, status: 200 });
    storage.findOrphanedLogs.mockResolvedValueOnce([ctx]);
    await materializeOrphanedLogs();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(storage.retireDocument).not.toHaveBeenCalled();
    expect(readMap(storage.bases.get(key)!)).toEqual({ seed: true, a: 1, b: 2 });
    expect(storage.logs.get(key)).toHaveLength(0);
  });

  it('must not lose an orphaned session via a rejected materialize in the startup sweep', async () => {
    const { ctx, key, ws } = await sessionWithEdits();
    const collab = getCollab(ctx);
    leaveCollab(ctx, ws);
    // The relay crashed before cleanup: only the rows remain.
    if (collab?.finishTimer) clearTimeout(collab.finishTimer);
    storage.findOrphanedLogs.mockResolvedValueOnce([
      { entityType: ctx.entityType, entityId: `${ctx.entityId}-orphan`, organizationId: ctx.organizationId },
    ]);
    const orphanKey = `${key}-orphan`;
    storage.bases.set(orphanKey, storage.bases.get(key)!);
    storage.logs.set(orphanKey, storage.logs.get(key)!);
    fetchMock.mockResolvedValue({ ok: false, status: 404 });

    await materializeOrphanedLogs();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(storage.retireDocument).not.toHaveBeenCalled();
    expect(storage.logs.get(orphanKey)).toHaveLength(2);
  });
});

const response = (status: number, type?: string) => ({ ok: status === 200, status, json: async () => ({ type }) });

const rejectionsSent = (ws: MockWebSocket) => ws.sent.map(decodeRejection).filter((code) => code !== null);

async function joinWithHandshake(ctx: ReturnType<typeof mockDocKey>) {
  const ws = mockWebSocket();
  joinCollab(ctx, ws);
  await applyFrame(mockSocketContext({ doc: ctx }), ws, buildSyncStep1(Y.encodeStateVector(new Y.Doc())));
  return ws;
}

describe('a document the entity rejects as it stands', () => {
  it('tells every socket of the session once, keeps the log as a retry does, tells a joining socket with its handshake, and tells all again once a window is written', async () => {
    const { ctx, key, ws, collab } = await sessionWithEdits();
    const peer = mockWebSocket();
    joinCollab(ctx, peer);

    fetchMock.mockResolvedValue(response(413, 'body_too_large'));
    expect(await runCompaction(collab)).toBe('too-large');
    expect(rejectionsSent(ws)).toEqual([yjsRejections.TooLarge]);
    expect(rejectionsSent(peer)).toEqual([yjsRejections.TooLarge]);
    expect(readMap(storage.bases.get(key)!)).toEqual({ seed: true });
    expect(storage.logs.get(key)).toHaveLength(2);

    // A repeated rejection and a transient one send the sockets nothing new.
    expect(await runCompaction(collab)).toBe('too-large');
    fetchMock.mockResolvedValue(response(503));
    expect(await runCompaction(collab)).toBe('retry');
    expect(rejectionsSent(ws)).toEqual([yjsRejections.TooLarge]);

    // A socket that joins while the rejection holds is told right after the seed id, before the handshake response.
    const joiner = await joinWithHandshake(ctx);
    expect(frameTypes(joiner.sent)).toEqual([yjsMessageTypes.SeedId, yjsMessageTypes.Rejection, yjsMessageTypes.Sync, yjsMessageTypes.Sync]);
    expect(rejectionsSent(joiner)).toEqual([yjsRejections.TooLarge]);

    fetchMock.mockResolvedValue(response(400, 'nested_too_deep'));
    expect(await runCompaction(collab)).toBe('too-deep');
    for (const socket of [ws, peer, joiner]) expect(rejectionsSent(socket).at(-1)).toBe(yjsRejections.TooDeep);
    expect(storage.logs.get(key)).toHaveLength(2);

    fetchMock.mockResolvedValue(response(200));
    expect(await runCompaction(collab)).toBe('ok');
    for (const socket of [ws, peer, joiner]) expect(rejectionsSent(socket).at(-1)).toBe(yjsRejections.None);
    expect(readMap(storage.bases.get(key)!)).toEqual({ seed: true, a: 1, b: 2 });
    expect(storage.logs.get(key)).toHaveLength(0);

    const later = await joinWithHandshake(ctx);
    expect(rejectionsSent(later)).toEqual([yjsRejections.None]);
  });

  it('must not keep a line on a document another relay wrote: a window the backend took clears it, and the overlapping fold stays a retry', async () => {
    const { ctx, key, ws, collab } = await sessionWithEdits();
    fetchMock.mockResolvedValueOnce(response(413, 'body_too_large'));
    expect(await runCompaction(collab)).toBe('too-large');

    // Another relay posts the same window and folds it first: this relay's post is taken, and its fold overlaps.
    fetchMock.mockImplementationOnce(async () => {
      storage.logs.set(key, []);
      return response(200);
    });
    expect(await runCompaction(collab)).toBe('retry');
    await expect(storage.foldLog.mock.results.at(-1)?.value).resolves.toBe('overlap');
    expect(collab.rejection).toBeNull();
    expect(rejectionsSent(ws)).toEqual([yjsRejections.TooLarge, yjsRejections.None]);
    expect(rejectionsSent(await joinWithHandshake(ctx))).toEqual([yjsRejections.None]);
  });

  it('must not leave a session that opens on a log not materialized without the rejection: it is posted without an edit, and every socket is told', async () => {
    const ctx = mockDocKey({ entityId: `rejection-${++counter}` });
    storage.bases.set(storageKey(ctx), mapUpdate('seed', true));
    // A session that ended on a rejected window left its rows.
    await storage.appendUpdate(ctx, 'user-1', mapUpdate('a', 1));
    fetchMock.mockResolvedValue(response(413, 'body_too_large'));

    const ws = await joinWithHandshake(ctx);
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(rejectionsSent(ws)).toEqual([yjsRejections.None, yjsRejections.TooLarge]);
    expect(storage.logs.get(storageKey(ctx))).toHaveLength(1);
  });
});

describe('a window the backend could not take', () => {
  it('must not keep a stale "too large" after a transient failure on the window that fixes it: posted again while a socket stays', async () => {
    const { key, ws, collab } = await sessionWithEdits();
    fetchMock.mockResolvedValue(response(413, 'body_too_large'));
    expect(await runCompaction(collab)).toBe('too-large');
    fetchMock.mockResolvedValue(response(503));
    expect(await runCompaction(collab)).toBe('retry');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(rejectionsSent(ws)).toEqual([yjsRejections.TooLarge]);

    fetchMock.mockResolvedValue(response(200));
    await vi.advanceTimersByTimeAsync(300_000);
    expect(rejectionsSent(ws)).toEqual([yjsRejections.TooLarge, yjsRejections.None]);
    expect(storage.logs.get(key)).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('must not hide a first rejection behind a transient failure: the retry tells it', async () => {
    const { ws, collab } = await sessionWithEdits();
    fetchMock.mockResolvedValue(response(503));
    expect(await runCompaction(collab)).toBe('retry');
    expect(rejectionsSent(ws)).toEqual([]);

    fetchMock.mockResolvedValue(response(413, 'body_too_large'));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(rejectionsSent(ws)).toEqual([yjsRejections.TooLarge]);
    // A rejection only an edit can change: nothing more is posted
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('must not post again for a session no socket holds: its finish posts once, as before', async () => {
    const { ctx, ws, collab } = await sessionWithEdits();
    fetchMock.mockResolvedValue(response(503));
    expect(await runCompaction(collab)).toBe('retry');
    leaveCollab(ctx, ws);
    await vi.advanceTimersByTimeAsync(grace);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(getCollab(ctx)).toBeUndefined();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("a deleted entity's rows go", () => {
  it('deletes the rows of a session whose entity no longer exists (410) at cleanup', async () => {
    const { ctx, key, ws } = await sessionWithEdits();
    fetchMock.mockResolvedValue({ ok: false, status: 410 });

    leaveCollab(ctx, ws);
    await vi.advanceTimersByTimeAsync(grace);

    // Nothing can receive the edits any more, unlike an access rejection (403), which keeps them.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(storage.retireDocument).toHaveBeenCalledTimes(1);
    expect(storage.bases.has(key)).toBe(false);
    expect(storage.logs.has(key)).toBe(false);
    expect(getCollab(ctx)).toBeUndefined();
  });

  it('deletes an orphaned session of an entity that no longer exists in the startup sweep', async () => {
    const orphan = mockDocKey({ entityId: `gone-${++counter}` });
    storage.bases.set(storageKey(orphan), mapUpdate('seed', true));
    await storage.appendUpdate(orphan, 'user-1', mapUpdate('a', 1));
    storage.findOrphanedLogs.mockResolvedValueOnce([orphan]);
    fetchMock.mockResolvedValue({ ok: false, status: 410 });

    await materializeOrphanedLogs();

    expect(storage.retireDocument).toHaveBeenCalledWith(orphan);
    expect(storage.logs.has(storageKey(orphan))).toBe(false);
  });
});
