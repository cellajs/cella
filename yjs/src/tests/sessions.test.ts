// review:unreviewed

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resourceLimits } from '../constants';
import { deferred, mockDocRef, mockWebSocket, storageMock } from './helpers';

vi.mock('../data/storage', () => storageMock());
vi.mock('../collab/compaction', () => ({ compactDocument: vi.fn().mockResolvedValue('ok') }));

const { getCollab, joinCollab, leaveCollab, broadcastToCollab, sendFrame, setCatchUpHandler, withDocumentLock } = await import('../collab/sessions');
const { retireDocument, stampDocumentActive } = await import('../data/storage');
const { compactDocument } = await import('../collab/compaction');

const grace = 5 * 60 * 1000;
/** How often a session stamps its row active: well inside grace, the startup sweep's cutoff. */
const activeStamp = 60 * 1000;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

// A unique entityId per test keeps the module-level session Map from leaking across tests.
let testCounter = 0;
function uniqueCtx(overrides?: Partial<ReturnType<typeof mockDocRef>>) {
  return mockDocRef({ entityId: `entity-${++testCounter}`, ...overrides });
}

describe('joinCollab / leaveCollab', () => {
  it('first join creates the session with an idle lock; a second join adds to it', () => {
    const ctx = uniqueCtx();
    const ws1 = mockWebSocket();
    const ws2 = mockWebSocket();
    const collab = joinCollab(ctx, ws1);
    expect(collab.sockets.size).toBe(1);
    expect(collab.chain).toBeInstanceOf(Promise);
    expect(joinCollab(ctx, ws2)).toBe(collab);
    expect(collab.sockets.size).toBe(2);
  });

  it('leave with peers remaining starts no cleanup; last leave starts the grace timer', () => {
    const ctx = uniqueCtx();
    const ws1 = mockWebSocket();
    const ws2 = mockWebSocket();
    joinCollab(ctx, ws1);
    const collab = joinCollab(ctx, ws2);
    leaveCollab(ctx, ws1);
    expect(collab.finishTimer).toBeUndefined();
    leaveCollab(ctx, ws2);
    expect(collab.finishTimer).toBeDefined();
  });

  it('rejoin during the grace period cancels cleanup', async () => {
    const ctx = uniqueCtx();
    const ws = mockWebSocket();
    const collab = joinCollab(ctx, ws);
    leaveCollab(ctx, ws);
    joinCollab(ctx, ws);
    expect(collab.finishTimer).toBeUndefined();
    await vi.advanceTimersByTimeAsync(grace);
    expect(compactDocument).not.toHaveBeenCalled();
    expect(getCollab(ctx)).toBe(collab);
  });

  it('must not delete the document row at cleanup: it compacts, keeps the row a returning client shares history with, and forgets the session', async () => {
    const ctx = uniqueCtx();
    const ws = mockWebSocket();
    const collab = joinCollab(ctx, ws);
    collab.compactTimer = setTimeout(() => {}, 3000);
    collab.compactDueAt = Date.now() + 10_000;
    leaveCollab(ctx, ws);

    await vi.advanceTimersByTimeAsync(grace);

    expect(compactDocument).toHaveBeenCalledWith(ctx, null, expect.anything());
    expect(retireDocument).not.toHaveBeenCalled();
    expect(collab.compactTimer).toBeUndefined();
    expect(collab.compactDueAt).toBeUndefined();
    expect(getCollab(ctx)).toBeUndefined();
  });

  it('deletes the rows at cleanup only when the entity is gone', async () => {
    const ctx = uniqueCtx();
    const ws = mockWebSocket();
    joinCollab(ctx, ws);
    vi.mocked(compactDocument).mockResolvedValueOnce('gone');
    leaveCollab(ctx, ws);
    await vi.advanceTimersByTimeAsync(grace);
    expect(retireDocument).toHaveBeenCalledWith(ctx);
    expect(getCollab(ctx)).toBeUndefined();
  });

  it('must not delete a log the backend did not write, nor retry it at cleanup: the session goes and the sweep takes the log', async () => {
    for (const fail of [
      () => vi.mocked(compactDocument).mockResolvedValueOnce('retry'),
      () => vi.mocked(compactDocument).mockRejectedValueOnce(new Error('db down')),
    ]) {
      const ctx = uniqueCtx();
      const ws = mockWebSocket();
      joinCollab(ctx, ws);
      fail();
      leaveCollab(ctx, ws);

      await vi.advanceTimersByTimeAsync(grace);
      expect(retireDocument).not.toHaveBeenCalled();
      expect(getCollab(ctx)).toBeUndefined();
    }
    // No timer is left behind: nothing runs again.
    await vi.advanceTimersByTimeAsync(grace * 2);
    expect(compactDocument).toHaveBeenCalledTimes(2);
  });

  it('a failed delete of a gone document still forgets the session', async () => {
    const ctx = uniqueCtx();
    const ws = mockWebSocket();
    joinCollab(ctx, ws);
    vi.mocked(compactDocument).mockResolvedValueOnce('gone');
    vi.mocked(retireDocument).mockRejectedValueOnce(new Error('db down'));
    leaveCollab(ctx, ws);
    await vi.advanceTimersByTimeAsync(grace);
    expect(getCollab(ctx)).toBeUndefined();
  });

  it('cleanup waits for a running locked task and aborts when a client rejoined meanwhile', async () => {
    const ctx = uniqueCtx();
    const ws = mockWebSocket();
    const collab = joinCollab(ctx, ws);
    const gate = deferred();
    void withDocumentLock(collab, () => gate.promise);
    leaveCollab(ctx, ws);

    await vi.advanceTimersByTimeAsync(grace);
    expect(compactDocument).not.toHaveBeenCalled();
    joinCollab(ctx, ws);
    gate.release();
    await vi.advanceTimersByTimeAsync(0);

    expect(compactDocument).not.toHaveBeenCalled();
    expect(retireDocument).not.toHaveBeenCalled();
    expect(getCollab(ctx)).toBe(collab);
  });

  it('must not strand a socket that joins while cleanup compacts: the session stays', async () => {
    const ctx = uniqueCtx();
    const ws = mockWebSocket();
    const collab = joinCollab(ctx, ws);
    const compaction = deferred();
    vi.mocked(compactDocument).mockImplementationOnce(async () => {
      await compaction.promise;
      return 'ok';
    });
    leaveCollab(ctx, ws);
    await vi.advanceTimersByTimeAsync(grace);
    expect(compactDocument).toHaveBeenCalledTimes(1);

    // A socket joins after cleanup checked for sockets, while its compaction is still materializing.
    const joiner = mockWebSocket();
    expect(joinCollab(ctx, joiner)).toBe(collab);
    compaction.release();
    await vi.advanceTimersByTimeAsync(0);

    // The relay still finds the joiner's session, so its updates are logged and relayed.
    expect(getCollab(ctx)).toBe(collab);
    expect(collab.sockets.has(joiner)).toBe(true);

    // Positive control: once the joiner leaves, cleanup runs to the end.
    leaveCollab(ctx, joiner);
    await vi.advanceTimersByTimeAsync(grace);
    expect(compactDocument).toHaveBeenCalledTimes(2);
    expect(getCollab(ctx)).toBeUndefined();
  });

  it('must not remove a newer open session via a cleanup a passing socket armed', async () => {
    const ctx = uniqueCtx();
    const compaction = deferred();
    vi.mocked(compactDocument).mockImplementationOnce(async () => {
      await compaction.promise;
      return 'empty';
    });
    const first = mockWebSocket();
    joinCollab(ctx, first);
    leaveCollab(ctx, first);
    await vi.advanceTimersByTimeAsync(grace);
    expect(compactDocument).toHaveBeenCalledTimes(1);

    // A socket joins while cleanup compacts and leaves again, arming a cleanup of its own.
    const passing = mockWebSocket();
    joinCollab(ctx, passing);
    leaveCollab(ctx, passing);
    compaction.release();
    await vi.advanceTimersByTimeAsync(0);

    const newerSocket = mockWebSocket();
    const session = joinCollab(ctx, newerSocket);
    await vi.advanceTimersByTimeAsync(grace * 2);

    expect(getCollab(ctx)).toBe(session);
    expect(session.sockets.has(newerSocket)).toBe(true);
    expect(newerSocket.closed).toBeNull();
  });

  it('must not forget the session of a socket that joined and left while cleanup compacted before its log is compacted', async () => {
    const ctx = uniqueCtx();
    const compaction = deferred();
    vi.mocked(compactDocument).mockImplementationOnce(async () => {
      await compaction.promise;
      return 'ok';
    });
    const first = mockWebSocket();
    const collab = joinCollab(ctx, first);
    leaveCollab(ctx, first);
    await vi.advanceTimersByTimeAsync(grace);

    // The passing socket joins after the compaction read the log: what it logs waits for the next compaction.
    const passing = mockWebSocket();
    joinCollab(ctx, passing);
    leaveCollab(ctx, passing);
    compaction.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(compactDocument).toHaveBeenCalledTimes(1);
    expect(getCollab(ctx)).toBe(collab);

    // Positive control: the cleanup the passing socket's leave armed compacts once more, then forgets the session.
    await vi.advanceTimersByTimeAsync(grace);
    expect(compactDocument).toHaveBeenCalledTimes(2);
    expect(getCollab(ctx)).toBeUndefined();
  });

  it('must not arm a second cleanup via a leave from a socket that is not in the session', async () => {
    const ctx = uniqueCtx();
    const ws = mockWebSocket();
    const collab = joinCollab(ctx, ws);
    leaveCollab(ctx, ws);
    const armed = collab.finishTimer;

    leaveCollab(ctx, ws);
    leaveCollab(ctx, mockWebSocket());
    expect(collab.finishTimer).toBe(armed);

    // Positive control: a join cancels the one cleanup, and none runs.
    joinCollab(ctx, mockWebSocket());
    await vi.advanceTimersByTimeAsync(grace * 2);
    expect(compactDocument).not.toHaveBeenCalled();
    expect(getCollab(ctx)).toBe(collab);
  });

  it('must not share a session between tenants via the same entity id', () => {
    const ctx = uniqueCtx();
    const ours = mockWebSocket();
    const theirs = mockWebSocket();
    const collab = joinCollab(ctx, ours);
    const other = joinCollab({ ...ctx, tenantId: 'tenant-2', organizationId: 'org-2' }, theirs);
    expect(other).not.toBe(collab);
    expect(other.doc.tenantId).toBe('tenant-2');
    broadcastToCollab(collab, new Uint8Array([1, 2, 3]));
    expect(theirs.sent).toHaveLength(0);
    // Positive control: the same tenant's document is the same session, and its members receive the broadcast.
    const peer = mockWebSocket();
    expect(joinCollab(ctx, peer)).toBe(collab);
    broadcastToCollab(collab, new Uint8Array([4, 5, 6]), ours);
    expect(peer.sent).toHaveLength(1);
  });

  it('holds sync frames for a socket mid-handshake and sends its awareness at once', () => {
    const joining = mockWebSocket();
    const collab = joinCollab(uniqueCtx(), joining);
    const held: Uint8Array[] = [];
    collab.handshakes.set(joining, held);
    broadcastToCollab(collab, new Uint8Array([0, 2, 7]));
    broadcastToCollab(collab, new Uint8Array([1, 9]));
    // A client hearing nothing for 30 s drops its socket: awareness keeps a slow load's socket open.
    expect(joining.sent).toEqual([new Uint8Array([1, 9])]);
    expect(held).toEqual([new Uint8Array([0, 2, 7])]);
  });

  it('leave for an unknown session is a no-op', () => {
    expect(() => leaveCollab(mockDocRef({ entityId: 'nope' }), mockWebSocket())).not.toThrow();
  });
});

describe('active stamps', () => {
  it('must not let a session look orphaned: it stamps its row active when it opens and every minute until it is forgotten', async () => {
    const ctx = uniqueCtx();
    const ws = mockWebSocket();
    // A failed stamp neither fails the join nor stops the next one.
    vi.mocked(stampDocumentActive).mockRejectedValueOnce(new Error('db down'));
    const collab = joinCollab(ctx, ws);
    expect(stampDocumentActive).toHaveBeenCalledTimes(1);
    expect(stampDocumentActive).toHaveBeenCalledWith(ctx);
    // A socket joining the open session stamps nothing more.
    const peer = mockWebSocket();
    joinCollab(ctx, peer);
    expect(stampDocumentActive).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(activeStamp);
    expect(stampDocumentActive).toHaveBeenCalledTimes(2);

    // Idle through its grace period, the session stays open until cleanup forgets it.
    await vi.advanceTimersByTimeAsync(activeStamp / 2);
    leaveCollab(ctx, ws);
    leaveCollab(ctx, peer);
    await vi.advanceTimersByTimeAsync(grace);
    expect(getCollab(ctx)).toBeUndefined();
    expect(stampDocumentActive).toHaveBeenCalledTimes(2 + grace / activeStamp);
    expect(stampDocumentActive).toHaveBeenLastCalledWith(collab.doc);

    await vi.advanceTimersByTimeAsync(activeStamp * 3);
    expect(stampDocumentActive).toHaveBeenCalledTimes(2 + grace / activeStamp);
  });

  it('catches up when the newest log row is one the session never relayed: a notice was missed', async () => {
    const caughtUp = vi.fn();
    setCatchUpHandler(caughtUp);
    try {
      const collab = joinCollab(uniqueCtx(), mockWebSocket());
      collab.seedId = 'gen-1';
      collab.seen.add(7);
      vi.mocked(stampDocumentActive).mockResolvedValueOnce({ exists: true, lastLogId: 7 }).mockResolvedValueOnce({ exists: true, lastLogId: 8 });

      await vi.advanceTimersByTimeAsync(activeStamp);
      expect(caughtUp).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(activeStamp);
      expect(caughtUp).toHaveBeenCalledExactlyOnceWith(collab);
    } finally {
      setCatchUpHandler(() => undefined);
    }
  });

  it('must not catch up a session that has not loaded its document: its handshake answers with all of it', async () => {
    const caughtUp = vi.fn();
    setCatchUpHandler(caughtUp);
    try {
      vi.mocked(stampDocumentActive).mockResolvedValue({ exists: true, lastLogId: 9 });
      joinCollab(uniqueCtx(), mockWebSocket());
      await vi.advanceTimersByTimeAsync(activeStamp);
      expect(caughtUp).not.toHaveBeenCalled();
    } finally {
      vi.mocked(stampDocumentActive).mockResolvedValue({ exists: true, lastLogId: null });
      setCatchUpHandler(() => undefined);
    }
  });
});

describe('a retired document', () => {
  it('must not keep serving a document whose row is gone: an active stamp that finds none ends the session with 1013', async () => {
    const ctx = uniqueCtx();
    const ws = mockWebSocket();
    const peer = mockWebSocket();
    const collab = joinCollab(ctx, ws);
    joinCollab(ctx, peer);
    // The first handshake loaded the row; then its entity was deleted, and its notice never arrived.
    collab.seedId = 'gen-1';
    vi.mocked(stampDocumentActive).mockResolvedValueOnce({ exists: false, lastLogId: null });

    await vi.advanceTimersByTimeAsync(activeStamp);

    expect(ws.closed).toEqual({ code: 1013, reason: 'Document retired' });
    expect(peer.closed).toEqual({ code: 1013, reason: 'Document retired' });
    expect(getCollab(ctx)).toBeUndefined();
    // No timer is left on the ended session: the sockets' reconnects open a session of their own.
    await vi.advanceTimersByTimeAsync(grace * 2);
    expect(stampDocumentActive).toHaveBeenCalledTimes(2);
    expect(compactDocument).not.toHaveBeenCalled();
  });

  it('must not end a session whose document is not seeded yet: a stamp that finds no row before the first handshake is no verdict', async () => {
    const ctx = uniqueCtx();
    const ws = mockWebSocket();
    vi.mocked(stampDocumentActive)
      .mockResolvedValueOnce({ exists: false, lastLogId: null })
      .mockResolvedValueOnce({ exists: false, lastLogId: null });
    const collab = joinCollab(ctx, ws);
    await vi.advanceTimersByTimeAsync(activeStamp);
    expect(stampDocumentActive).toHaveBeenCalledTimes(2);
    expect(getCollab(ctx)).toBe(collab);
    expect(ws.closed).toBeNull();
  });
});

describe('withDocumentLock', () => {
  it('serializes tasks in order and a failed task releases the lock', async () => {
    const collab = joinCollab(uniqueCtx(), mockWebSocket());
    const order: string[] = [];
    const gate = deferred();
    const first = withDocumentLock(collab, async () => {
      await gate.promise;
      order.push('first');
    });
    const second = withDocumentLock(collab, async () => {
      order.push('second');
      throw new Error('fail');
    });
    const third = withDocumentLock(collab, async () => {
      order.push('third');
      return 3;
    });
    gate.release();
    await first;
    await expect(second).rejects.toThrow('fail');
    expect(await third).toBe(3);
    expect(order).toEqual(['first', 'second', 'third']);
  });
});

describe('broadcastToCollab', () => {
  it('broadcasts to all open peers except the sender', () => {
    const ctx = uniqueCtx();
    const sender = mockWebSocket();
    const peer = mockWebSocket();
    const closed = mockWebSocket({ readyState: 3 });
    const collab = joinCollab(ctx, sender);
    joinCollab(ctx, peer);
    joinCollab(ctx, closed);

    const message = new Uint8Array([1, 2, 3]);
    broadcastToCollab(collab, message, sender);

    expect(sender.sent).toHaveLength(0);
    expect(peer.sent).toEqual([message]);
    expect(closed.sent).toHaveLength(0);
  });

  it('must not buffer without bound for a socket that never reads: past the ceiling it is ended at once', () => {
    const ctx = uniqueCtx();
    const reader = mockWebSocket();
    const silent = mockWebSocket({ bufferedAmount: resourceLimits.socket.maxBufferedBytes + 1 });
    const collab = joinCollab(ctx, reader);
    joinCollab(ctx, silent);

    broadcastToCollab(collab, new Uint8Array([1, 2, 3]));

    // A close would keep the buffer until the close timer.
    expect(silent.terminated).toBe(true);
    expect(silent.sent).toHaveLength(0);
    expect(reader.sent).toHaveLength(1);
  });
});

describe('sendFrame', () => {
  const frame = new Uint8Array([4, 0]);

  it('must not write to a socket past its own buffer ceiling on a direct send, as a handshake answer makes: it is ended and gets nothing', () => {
    const silent = mockWebSocket({ bufferedAmount: resourceLimits.socket.maxBufferedBytes + 1 });
    sendFrame('tenant-1', silent, frame);
    expect(silent.terminated).toBe(true);
    expect(silent.sent).toHaveLength(0);

    // Positive control: a socket that drains gets the frame.
    const reader = mockWebSocket();
    sendFrame('tenant-1', reader, frame);
    expect(reader.sent).toEqual([frame]);
  });
});
