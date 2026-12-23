// review:unreviewed

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeStorage, mapUpdate, mockDocKey, readMap, storageKey, undecodableUpdate } from './helpers';

const storage = fakeStorage();
vi.mock('../data/storage', () => storage);
// A cap of three outside writes per request stands for the backend's ten thousand.
vi.mock('#/modules/yjs/helpers/yjs-log', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#/modules/yjs/helpers/yjs-log')>()),
  yjsMaxOutsideWriteIds: 3,
}));
vi.mock('../collab/materialize', () => ({
  postMaterialize: vi.fn().mockResolvedValue('ok'),
  stateToBlocksJsonOrNull: vi.fn(() => '[{"type":"paragraph"}]'),
}));

const { compactDocument } = await import('../collab/compaction');
const { postMaterialize, stateToBlocksJsonOrNull } = await import('../collab/materialize');

const doc = mockDocKey();
const key = storageKey(doc);

beforeEach(() => {
  vi.clearAllMocks();
  storage.bases.clear();
  storage.seedIds.clear();
  storage.logs.clear();
  // The session row a handshake seeded: every window extends it.
  storage.bases.set(key, mapUpdate('seed', true));
});

describe('compactDocument', () => {
  it('returns empty and writes nothing when the log has no rows', async () => {
    expect(await compactDocument(doc, null)).toBe('empty');
    expect(postMaterialize).not.toHaveBeenCalled();
    expect(storage.foldLog).not.toHaveBeenCalled();
  });

  it('merges base and log, posts the blocks JSON for the last editor, then replaces the base and deletes the rows', async () => {
    await storage.appendUpdate(doc, 'user-a', mapUpdate('a', 1));
    await storage.appendUpdate(doc, 'user-b', mapUpdate('b', 2));
    await storage.appendUpdate(doc, null, mapUpdate('server', 3));
    const [, typed, server] = storage.logs.get(key)!;
    typed.createdAt = '2026-12-01T10:00:00.000Z';

    expect(await compactDocument(doc, null)).toBe('ok');

    expect(stateToBlocksJsonOrNull).toHaveBeenCalledTimes(1);
    // Senders newest first: the backend credits the first who may still update the entity.
    // The outside write credits no one; its id tells the backend the merge holds it.
    // The merge counts as edited when its newest typing arrived, whatever the outside write's time.
    expect(postMaterialize).toHaveBeenCalledWith(doc, ['user-b', 'user-a'], '[{"type":"paragraph"}]', [server.id], typed.createdAt);
    expect(readMap(storage.bases.get(key)!)).toEqual({ seed: true, a: 1, b: 2, server: 3 });
    expect(storage.logs.get(key)).toHaveLength(0);
  });

  it('must not let one logged row that will not merge block the document: it is discarded and the rest is materialized', async () => {
    await storage.appendUpdate(doc, 'user-a', mapUpdate('a', 1));
    await storage.appendUpdate(doc, 'user-x', undecodableUpdate);
    await storage.appendUpdate(doc, 'user-b', mapUpdate('b', 2));

    expect(await compactDocument(doc, null)).toBe('ok');
    // The row's sender wrote nothing, so it is not credited.
    expect(postMaterialize).toHaveBeenCalledWith(doc, ['user-b', 'user-a'], '[{"type":"paragraph"}]', [], expect.any(String));
    expect(readMap(storage.bases.get(key)!)).toEqual({ seed: true, a: 1, b: 2 });
    expect(storage.logs.get(key)).toHaveLength(0);

    // Positive control: the next window compacts normally.
    await storage.appendUpdate(doc, 'user-a', mapUpdate('c', 3));
    expect(await compactDocument(doc, null)).toBe('ok');
    expect(readMap(storage.bases.get(key)!)).toEqual({ seed: true, a: 1, b: 2, c: 3 });
  });

  it('a window whose only rows will not merge writes nothing and keeps nothing', async () => {
    await storage.appendUpdate(doc, 'user-x', undecodableUpdate);
    expect(await compactDocument(doc, null)).toBe('empty');
    expect(postMaterialize).not.toHaveBeenCalled();
    expect(storage.logs.get(key)).toHaveLength(0);
    expect(readMap(storage.bases.get(key)!)).toEqual({ seed: true });
  });

  it('folds a window of outside writes alone without posting it: the entity row holds the last outside write already', async () => {
    await storage.appendUpdate(doc, null, mapUpdate('a', 1));
    await storage.appendUpdate(doc, null, mapUpdate('b', 2));

    expect(await compactDocument(doc, null)).toBe('ok');

    expect(postMaterialize).not.toHaveBeenCalled();
    expect(stateToBlocksJsonOrNull).not.toHaveBeenCalled();
    expect(readMap(storage.bases.get(key)!)).toEqual({ seed: true, a: 1, b: 2 });
    expect(storage.logs.get(key)).toHaveLength(0);
  });

  it('must not lose an outside write committed during the POST: the 409 is a retry, and the next window identifies its row', async () => {
    await storage.appendUpdate(doc, 'user-1', mapUpdate('typed', 1));
    let outside = 0;
    vi.mocked(postMaterialize).mockImplementationOnce(async () => {
      const appended = await storage.appendUpdate(doc, null, mapUpdate('outside', 2));
      if (appended.status === 'appended') outside = appended.id;
      // The backend finds an outside write the window lacks.
      return 'retry';
    });

    expect(await compactDocument(doc, null)).toBe('retry');
    expect(storage.foldLog).not.toHaveBeenCalled();
    expect(readMap(storage.bases.get(key)!)).toEqual({ seed: true });

    expect(await compactDocument(doc, null)).toBe('ok');
    expect(vi.mocked(postMaterialize).mock.calls[1][3]).toEqual([outside]);
    expect(readMap(storage.bases.get(key)!)).toEqual({ seed: true, typed: 1, outside: 2 });
    expect(storage.logs.get(key)).toHaveLength(0);
  });

  it('must not name more outside writes than the backend takes: the oldest fold alone first, and the rest are posted', async () => {
    await storage.appendUpdate(doc, 'user-1', mapUpdate('typed', 0));
    for (let i = 1; i <= 5; i++) await storage.appendUpdate(doc, null, mapUpdate(`outside${i}`, i));
    const serverIds = storage.logs
      .get(key)!
      .filter((row) => row.userId === null)
      .map((row) => row.id);

    expect(await compactDocument(doc, null)).toBe('ok');

    // Three folded unmaterialized, then one request for the client's row and the two outside writes left.
    expect(storage.foldLog).toHaveBeenCalledTimes(2);
    expect(storage.foldLog.mock.calls[0][2]).toEqual(serverIds.slice(0, 3));
    expect(postMaterialize).toHaveBeenCalledTimes(1);
    expect(vi.mocked(postMaterialize).mock.calls[0][3]).toEqual(serverIds.slice(3));
    expect(readMap(storage.bases.get(key)!)).toEqual({ seed: true, typed: 0, outside1: 1, outside2: 2, outside3: 3, outside4: 4, outside5: 5 });
    expect(storage.logs.get(key)).toHaveLength(0);
  });

  it('must not write a merge whose rows another compaction folded meanwhile: rolled back, it is a retry', async () => {
    await storage.appendUpdate(doc, 'user-1', mapUpdate('a', 1));
    vi.mocked(postMaterialize).mockImplementationOnce(async () => {
      // A second relay, during a rollout, folds the same rows into a newer base.
      storage.bases.set(key, mapUpdate('newer', true));
      storage.logs.set(key, []);
      return 'ok';
    });

    expect(await compactDocument(doc, null)).toBe('retry');
    expect(readMap(storage.bases.get(key)!)).toEqual({ newer: true });
  });

  it('tells its observer the rows it read before anything folds, and the rows that left the log', async () => {
    await storage.appendUpdate(doc, 'user-x', undecodableUpdate);
    await storage.appendUpdate(doc, 'user-1', mapUpdate('a', 1));
    const [bad, good] = storage.logs.get(key)!;
    const events: string[] = [];
    vi.mocked(postMaterialize).mockImplementationOnce(async () => {
      events.push('post');
      return 'ok';
    });

    await compactDocument(doc, null, {
      read: (rows) => events.push(`read ${rows.map((row) => row.id)}`),
      removed: (ids) => events.push(`removed ${ids}`),
    });

    expect(events).toEqual([`removed ${bad.id}`, `read ${good.id}`, 'post', `removed ${good.id}`]);
  });

  it('must not write a document retired under the session: nothing is posted or folded', async () => {
    // The entity was deleted: its retirement took the document row and its log.
    storage.bases.delete(key);
    expect(await compactDocument(doc, 'gen-0')).toBe('retired');
    expect(postMaterialize).not.toHaveBeenCalled();
    expect(storage.foldLog).not.toHaveBeenCalled();

    // Positive control: under its document row, a log is materialized.
    storage.bases.set(key, mapUpdate('seed', true));
    await storage.appendUpdate(doc, 'user-1', mapUpdate('a', 1));
    expect(await compactDocument(doc, 'gen-0')).toBe('ok');
    expect(readMap(storage.bases.get(key)!)).toEqual({ seed: true, a: 1 });
  });

  it('lists at most twenty editors, the most recent', async () => {
    for (let i = 0; i < 25; i++) await storage.appendUpdate(doc, `user-${i}`, mapUpdate(`k${i}`, i));
    expect(await compactDocument(doc, null)).toBe('ok');
    const editors = vi.mocked(postMaterialize).mock.calls[0]?.[1];
    expect(editors).toHaveLength(20);
    expect(editors?.[0]).toBe('user-24');
    expect(editors?.at(-1)).toBe('user-5');
  });

  it('gone leaves the base and the log for the caller to delete, unfolded', async () => {
    await storage.appendUpdate(doc, 'user-1', mapUpdate('a', 1));
    vi.mocked(postMaterialize).mockResolvedValueOnce('gone');
    expect(await compactDocument(doc, null)).toBe('gone');
    expect(storage.foldLog).not.toHaveBeenCalled();
  });

  it('retry leaves the base and the log untouched, so the base only holds materialized state', async () => {
    await storage.appendUpdate(doc, 'user-1', mapUpdate('a', 1));
    vi.mocked(postMaterialize).mockResolvedValueOnce('retry');
    expect(await compactDocument(doc, null)).toBe('retry');
    expect(storage.foldLog).not.toHaveBeenCalled();
    expect(storage.logs.get(key)).toHaveLength(1);
    expect(readMap(storage.bases.get(key)!)).toEqual({ seed: true });
  });

  it('unparseable state is never posted and keeps the log', async () => {
    await storage.appendUpdate(doc, 'user-1', mapUpdate('a', 1));
    vi.mocked(stateToBlocksJsonOrNull).mockReturnValueOnce(null);
    expect(await compactDocument(doc, null)).toBe('retry');
    expect(postMaterialize).not.toHaveBeenCalled();
    expect(storage.foldLog).not.toHaveBeenCalled();
    expect(storage.logs.get(key)).toHaveLength(1);
  });

  it('deletes only the rows it read, so a concurrent append survives', async () => {
    await storage.appendUpdate(doc, 'user-1', mapUpdate('a', 1));
    vi.mocked(postMaterialize).mockImplementationOnce(async () => {
      await storage.appendUpdate(doc, 'user-1', mapUpdate('late', true));
      return 'ok';
    });
    expect(await compactDocument(doc, null)).toBe('ok');
    const rows = storage.logs.get(key)!;
    expect(rows).toHaveLength(1);
    expect(readMap(rows[0].payload)).toEqual({ late: true });
  });

  it("must not touch a document reseeded under another seed id than the session's: its log is the new session's", async () => {
    await storage.appendUpdate(doc, 'user-1', mapUpdate('new session', 1));

    expect(await compactDocument(doc, 'gen-retired')).toBe('reseeded');
    expect(postMaterialize).not.toHaveBeenCalled();
    expect(readMap(storage.bases.get(key)!)).toEqual({ seed: true });
    expect(storage.logs.get(key)).toHaveLength(1);
  });

  it('must not write a merge over a document reseeded while its window was materialized: nothing of the new seed is touched', async () => {
    await storage.appendUpdate(doc, 'user-1', mapUpdate('old history', 1));
    const reseed = mapUpdate('reseeded', true);
    vi.mocked(postMaterialize).mockImplementationOnce(async () => {
      // The document is retired and reseeded, under a new seed id, before this window's base is written.
      await storage.retireDocument(doc);
      storage.bases.set(key, reseed);
      storage.seedIds.set(key, 'gen-reseeded');
      return 'ok';
    });

    expect(await compactDocument(doc, 'gen-0')).toBe('reseeded');
    expect(readMap(storage.bases.get(key)!)).toEqual({ reseeded: true });
  });
});
