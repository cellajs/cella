import { yjsMessageTypes, yjsRefusals } from 'shared/utils/yjs-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  buildSyncStep1,
  decodeRefusal,
  fakeStorage,
  frameTypes,
  type MockWebSocket,
  mapUpdate,
  mockScope,
  mockSocketContext,
  mockWebSocket,
  readMap,
  storageKey,
} from './helpers';

// Real compaction, materialize, cleanup and sweep over in-memory storage; the backend answers through a stubbed fetch.
const storage = fakeStorage();
vi.mock('../data/storage', () => storage);

const { getCollab, joinCollab, leaveCollab } = await import('../sync/session-manager');
const { handleMessage, runCompaction } = await import('../sync/relay');
const { materializeOrphanedLogs } = await import('../sync/sweep');

const grace = 5 * 60 * 1000;
const fetchMock = vi.fn();

let counter = 0;
/** A verified session on a fresh document whose base holds the written seed and whose log holds two unwritten edits. */
async function sessionWithEdits() {
  const ctx = mockScope({ entityId: `refusal-${++counter}` });
  const key = storageKey(ctx);
  storage.bases.set(key, mapUpdate('seed', true));
  await storage.appendUpdate(ctx, 'user-1', mapUpdate('a', 1));
  // The last editor lost access mid-session: the backend refuses the write credited to them.
  await storage.appendUpdate(ctx, 'user-2', mapUpdate('b', 2));
  const ws = mockWebSocket();
  const collab = joinCollab(ctx, ws as never);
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

describe('a refused materialize keeps the edits', () => {
  it('must not lose edits via a materialize refused for access (403) in a window and at cleanup: the sweep writes them later', async () => {
    const { ctx, key, ws, collab } = await sessionWithEdits();
    fetchMock.mockResolvedValue({ ok: false, status: 403 });
    expect(await runCompaction(collab)).toBe('retry');

    leaveCollab(ctx, ws as never);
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
    storage.findStaleDocuments.mockResolvedValueOnce([ctx]);
    await materializeOrphanedLogs();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(storage.retireDocument).not.toHaveBeenCalled();
    expect(readMap(storage.bases.get(key)!)).toEqual({ seed: true, a: 1, b: 2 });
    expect(storage.logs.get(key)).toHaveLength(0);
  });

  it('must not lose an orphaned session via a refused materialize in the startup sweep', async () => {
    const { ctx, key, ws } = await sessionWithEdits();
    const collab = getCollab(ctx);
    leaveCollab(ctx, ws as never);
    // The relay crashed before cleanup: only the rows remain.
    if (collab?.finishTimer) clearTimeout(collab.finishTimer);
    storage.findStaleDocuments.mockResolvedValueOnce([
      { entityType: ctx.entityType, entityId: `${ctx.entityId}-orphan`, tenantId: ctx.tenantId, organizationId: ctx.organizationId },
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

/** The backend's answer to a materialize: a status, and the problem `type` its body names. */
const answer = (status: number, type?: string) => ({ ok: status === 200, status, json: async () => ({ type }) });

/** The refusal codes a socket was sent, in order. */
const refusalsSent = (ws: MockWebSocket) => ws.sent.map(decodeRefusal).filter((code) => code !== null);

/** A second socket of the session opens and sends its handshake Step1. */
async function joinWithHandshake(ctx: ReturnType<typeof mockScope>) {
  const ws = mockWebSocket();
  joinCollab(ctx, ws as never);
  await handleMessage(mockSocketContext({ requested: ctx }), ctx, ws as never, buildSyncStep1(Y.encodeStateVector(new Y.Doc())));
  return ws;
}

describe('a document the entity refuses as it stands', () => {
  it('tells every socket of the session once, keeps the log as a retry does, tells a joining socket with its handshake, and tells all again once a window is written', async () => {
    const { ctx, key, ws, collab } = await sessionWithEdits();
    const peer = mockWebSocket();
    joinCollab(ctx, peer as never);

    fetchMock.mockResolvedValue(answer(413, 'body_too_large'));
    expect(await runCompaction(collab)).toBe('too-large');
    expect(refusalsSent(ws)).toEqual([yjsRefusals.TooLarge]);
    expect(refusalsSent(peer)).toEqual([yjsRefusals.TooLarge]);
    expect(readMap(storage.bases.get(key)!)).toEqual({ seed: true });
    expect(storage.logs.get(key)).toHaveLength(2);

    // The same verdict again, and a refusal that can pass, change nothing the sockets were told.
    expect(await runCompaction(collab)).toBe('too-large');
    fetchMock.mockResolvedValue(answer(503));
    expect(await runCompaction(collab)).toBe('retry');
    expect(refusalsSent(ws)).toEqual([yjsRefusals.TooLarge]);

    // A socket that joins while it holds: right after the generation, before the handshake's answer.
    const joiner = await joinWithHandshake(ctx);
    expect(frameTypes(joiner.sent)).toEqual([yjsMessageTypes.Generation, yjsMessageTypes.Refusal, yjsMessageTypes.Sync, yjsMessageTypes.Sync]);
    expect(refusalsSent(joiner)).toEqual([yjsRefusals.TooLarge]);

    fetchMock.mockResolvedValue(answer(400, 'nested_too_deep'));
    expect(await runCompaction(collab)).toBe('too-deep');
    for (const socket of [ws, peer, joiner]) expect(refusalsSent(socket).at(-1)).toBe(yjsRefusals.TooDeep);
    expect(storage.logs.get(key)).toHaveLength(2);

    fetchMock.mockResolvedValue(answer(200));
    expect(await runCompaction(collab)).toBe('ok');
    for (const socket of [ws, peer, joiner]) expect(refusalsSent(socket).at(-1)).toBe(yjsRefusals.None);
    expect(readMap(storage.bases.get(key)!)).toEqual({ seed: true, a: 1, b: 2 });
    expect(storage.logs.get(key)).toHaveLength(0);

    // Written: a socket that joins now is told nothing.
    const later = await joinWithHandshake(ctx);
    expect(refusalsSent(later)).toEqual([]);
  });

  it('must not keep a line on a document another relay wrote: a window the backend took clears it, and the overlapping fold stays a retry', async () => {
    const { ctx, key, ws, collab } = await sessionWithEdits();
    fetchMock.mockResolvedValueOnce(answer(413, 'body_too_large'));
    expect(await runCompaction(collab)).toBe('too-large');

    // A second relay on the document posts the same window and folds it first: this relay's post is taken, its fold overlaps.
    fetchMock.mockImplementationOnce(async () => {
      storage.logs.set(key, []);
      return answer(200);
    });
    expect(await runCompaction(collab)).toBe('retry');
    await expect(storage.foldLog.mock.results.at(-1)?.value).resolves.toBe('overlap');
    expect(collab.refusal).toBeNull();
    expect(refusalsSent(ws)).toEqual([yjsRefusals.TooLarge, yjsRefusals.None]);
    expect(refusalsSent(await joinWithHandshake(ctx))).toEqual([]);
  });

  it('must not leave a session that opens on an unwritten log without the verdict: it is posted without an edit, and every socket is told', async () => {
    const ctx = mockScope({ entityId: `refusal-${++counter}` });
    storage.bases.set(storageKey(ctx), mapUpdate('seed', true));
    // A session that ended on a refused window left its rows.
    await storage.appendUpdate(ctx, 'user-1', mapUpdate('a', 1));
    fetchMock.mockResolvedValue(answer(413, 'body_too_large'));

    const ws = await joinWithHandshake(ctx);
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(refusalsSent(ws)).toEqual([yjsRefusals.TooLarge]);
    expect(storage.logs.get(storageKey(ctx))).toHaveLength(1);
  });
});

describe('a window the backend could not take', () => {
  it('must not keep a stale "too large" after a transient failure on the window that fixes it: posted again with backoff while a socket stays', async () => {
    const { key, ws, collab } = await sessionWithEdits();
    fetchMock.mockResolvedValue(answer(413, 'body_too_large'));
    expect(await runCompaction(collab)).toBe('too-large');
    fetchMock.mockResolvedValue(answer(503));
    expect(await runCompaction(collab)).toBe('retry');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // 30 s, then twice as long each time, up to 5 minutes
    for (const [wait, posts] of [
      [30_000, 3],
      [60_000, 4],
      [120_000, 5],
      [240_000, 6],
      [300_000, 7],
      [300_000, 8],
    ]) {
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(fetchMock).toHaveBeenCalledTimes(posts - 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchMock).toHaveBeenCalledTimes(posts);
    }
    expect(refusalsSent(ws)).toEqual([yjsRefusals.TooLarge]);

    fetchMock.mockResolvedValue(answer(200));
    await vi.advanceTimersByTimeAsync(300_000);
    expect(refusalsSent(ws)).toEqual([yjsRefusals.TooLarge, yjsRefusals.None]);
    expect(storage.logs.get(key)).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(9);
  });

  it('must not hide a first refusal behind a transient failure: the retry tells it', async () => {
    const { ws, collab } = await sessionWithEdits();
    fetchMock.mockResolvedValue(answer(503));
    expect(await runCompaction(collab)).toBe('retry');
    expect(refusalsSent(ws)).toEqual([]);

    fetchMock.mockResolvedValue(answer(413, 'body_too_large'));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(refusalsSent(ws)).toEqual([yjsRefusals.TooLarge]);
    // A refusal only an edit can change: nothing more is posted
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('must not post again for a session no socket holds: its finish posts once, as before', async () => {
    const { ctx, ws, collab } = await sessionWithEdits();
    fetchMock.mockResolvedValue(answer(503));
    expect(await runCompaction(collab)).toBe('retry');
    leaveCollab(ctx, ws as never);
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

    leaveCollab(ctx, ws as never);
    await vi.advanceTimersByTimeAsync(grace);

    // Nothing can receive the edits any more, unlike an access refusal (403), which keeps them.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(storage.retireDocument).toHaveBeenCalledTimes(1);
    expect(storage.bases.has(key)).toBe(false);
    expect(storage.logs.has(key)).toBe(false);
    expect(getCollab(ctx)).toBeUndefined();
  });

  it('deletes an orphaned session of an entity that no longer exists in the startup sweep', async () => {
    const orphan = mockScope({ entityId: `gone-${++counter}` });
    storage.bases.set(storageKey(orphan), mapUpdate('seed', true));
    await storage.appendUpdate(orphan, 'user-1', mapUpdate('a', 1));
    storage.findStaleDocuments.mockResolvedValueOnce([orphan]);
    fetchMock.mockResolvedValue({ ok: false, status: 410 });

    await materializeOrphanedLogs();

    expect(storage.retireDocument).toHaveBeenCalledWith(orphan);
    expect(storage.logs.has(storageKey(orphan))).toBe(false);
  });
});
