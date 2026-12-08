import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Mocks must precede the import of the module under test.
vi.mock('../pipeline/process-flush', () => ({ processFlush: vi.fn() }));
vi.mock('../pipeline/verify', () => ({ rebuildBooks: vi.fn(async () => {}) }));

vi.mock('../pipeline/parse-message', () => ({
  parseMessage: vi.fn(() => ({
    activity: {
      action: 'update',
      entityType: 'task',
      resourceType: null,
      subjectId: 'gen-abc123',
      projectId: 'proj-1',
      organizationId: 'org-1',
      tableName: 'tasks',
      type: 'task.updated',
      tenantId: 'tenant-1',
      actorId: 'user-1',
      changedFields: null,
      stx: null,
    },
    rowData: { id: 'gen-abc123' },
    oldRowData: null,
    tableMeta: { kind: 'entity', type: 'task', table: {} },
  })),
}));

import { activityContextPrefix, securityEventPrefix } from 'shared/sync/replication';
import { resourceLimits } from '../constants';
import { log } from '../lib/pino';
import { flushHasFailed, handleDataMessage, resetBuffers } from '../pipeline/handle-message';
import { metrics } from '../services/cdc-metrics';
import { fence } from '../services/fence';
import { replicationState } from '../services/replication-state';
import { dmlMessage } from './factories';

const { parseMessage } = await import('../pipeline/parse-message');
const mocked = vi.mocked(parseMessage);
const { processFlush } = await import('../pipeline/process-flush');
const { rebuildBooks } = await import('../pipeline/verify');

const mockDmlMessage = (tag: 'insert' | 'update' | 'delete', id: string) => dmlMessage(tag, 'tasks', { id });

const begin = (commitLsn: string) => handleDataMessage(commitLsn, { tag: 'begin', xid: 7, commitLsn, commitTime: BigInt(0) });
const commit = (commitEndLsn: string) => handleDataMessage(commitEndLsn, { tag: 'commit', commitEndLsn } as never);

/** A service that takes every acknowledgement, as an open subscription does. */
const serviceWith = (acknowledge = vi.fn(async () => true)) => {
  const stop = vi.fn(async () => {});
  replicationState.service = { acknowledge, stop } as unknown as typeof replicationState.service;
  return { acknowledge, stop };
};

beforeEach(async () => {
  replicationState.reset();
  await resetBuffers();
  vi.clearAllMocks();
});

describe('handleDataMessage: a worker that is behind', () => {
  it('measures how far it is behind from the commit time of the transaction it reads', async () => {
    // As the replication client reports it: microseconds since the Unix epoch.
    const commitTime = BigInt(Date.now() - 15_000) * 1000n;

    await handleDataMessage('0/1', { tag: 'begin', xid: 7, commitLsn: '0/9', commitTime });

    expect(replicationState.lagMs).toBeGreaterThanOrEqual(15_000);
    expect(replicationState.lagMs).toBeLessThan(20_000);
  });
});

describe('handleDataMessage: a change the parser drops', () => {
  it('acknowledges nothing for it: the idle acknowledgement moves the slot past it', async () => {
    const { acknowledge } = serviceWith();

    await begin('0/90');
    mocked.mockReturnValueOnce(null);
    await handleDataMessage('0/7', mockDmlMessage('insert', 'usr-1'));

    // A position inside a source transaction acknowledges nothing a slot can use.
    expect(acknowledge).not.toHaveBeenCalled();
    expect(replicationState.lastAckedLsn).toBeNull();
    expect(processFlush).not.toHaveBeenCalled();
  });
});

describe('handleDataMessage: what a flush acknowledges', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('acknowledges the end of the commit of the last source transaction of a flush', async () => {
    const { acknowledge } = serviceWith();

    // Flushed at once: the two that follow wait for the rest of its window.
    await begin('0/80');
    await handleDataMessage('0/05', mockDmlMessage('insert', 'usr-0'));
    await commit('0/88');
    await begin('0/90');
    await handleDataMessage('0/10', mockDmlMessage('insert', 'usr-1'));
    await commit('0/98');
    await begin('0/A0');
    await handleDataMessage('0/20', mockDmlMessage('insert', 'usr-2'));
    await commit('0/A8');
    await vi.runAllTimersAsync();

    // One flush of two source transactions. 0/20, its last change, lies before the second commit.
    expect(processFlush).toHaveBeenCalledTimes(2);
    expect(acknowledge.mock.calls).toEqual([['0/88'], ['0/A8']]);
    expect(replicationState.lastAckedLsn).toBe('0/A8');
  });

  it('must not move the acknowledged position backwards from one flush to the next', async () => {
    const { acknowledge } = serviceWith();

    // A long transaction wrote first and committed last: its changes lie before the commit of the short one.
    await begin('0/90');
    await handleDataMessage('0/50', mockDmlMessage('insert', 'usr-1'));
    await commit('0/98');
    await vi.runAllTimersAsync();
    await begin('0/200');
    await handleDataMessage('0/10', mockDmlMessage('insert', 'usr-2'));
    await commit('0/208');
    await vi.runAllTimersAsync();

    // By the positions of the changes the second acknowledgement would be 0/10, behind the first.
    expect(acknowledge.mock.calls).toEqual([['0/98'], ['0/208']]);
  });

  it('forgets the failure it was reading again from once a flush is recorded', async () => {
    serviceWith();
    replicationState.recordFailure('0/10', new Error('refused'));

    await begin('0/90');
    await handleDataMessage('0/10', mockDmlMessage('insert', 'usr-1'));
    await commit('0/98');
    await vi.runAllTimersAsync();

    expect(replicationState.failure).toBeNull();
  });
});

describe("handleDataMessage: a change's place in its transaction", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Every change handed to a flush, as its transaction's commit position and its index there. */
  const flushed = () =>
    vi
      .mocked(processFlush)
      .mock.calls.flatMap(([transactions]) => transactions.flat().flatMap((item) => ('result' in item ? [`${item.commitLsn}#${item.index}`] : [])));

  it('gives each change its transaction commit position and its index there', async () => {
    await begin('0/90');
    // A COPY writes a page of rows in one WAL record: each arrives with that record's LSN, and its own index.
    for (const id of ['usr-1', 'usr-2', 'usr-3']) await handleDataMessage('0/10', mockDmlMessage('insert', id));
    await commit('0/90');
    await begin('0/A0');
    await handleDataMessage('0/20', mockDmlMessage('insert', 'usr-4'));
    await commit('0/A0');
    await vi.runAllTimersAsync();

    expect(flushed()).toEqual(['0/90#0', '0/90#1', '0/90#2', '0/A0#0']);
  });

  it('counts a change it skips, so the next one has the same index on every delivery', async () => {
    await begin('0/90');
    mocked.mockReturnValueOnce(null);
    await handleDataMessage('0/10', mockDmlMessage('insert', 'usr-1'));
    await handleDataMessage('0/11', mockDmlMessage('insert', 'usr-2'));
    await commit('0/90');
    await vi.runAllTimersAsync();

    expect(flushed()).toEqual(['0/90#1']);
  });

  it('counts from the start again for a new subscription', async () => {
    await begin('0/90');
    await handleDataMessage('0/10', mockDmlMessage('insert', 'usr-1'));
    // The stream starts over at the acknowledged position and delivers the same transaction again.
    await resetBuffers();
    await begin('0/90');
    await handleDataMessage('0/10', mockDmlMessage('insert', 'usr-1'));
    await commit('0/90');
    await vi.runAllTimersAsync();

    expect(flushed()).toEqual(['0/90#0']);
  });
});

describe('handleDataMessage: the marker of a recount', () => {
  const marker = (content: string) =>
    handleDataMessage('0/C0', { tag: 'message', prefix: 'sync-fence', content: new TextEncoder().encode(content) } as never);

  afterEach(() => {
    fence.close();
  });

  it('flushes what came before it, then tells the fence the stream has passed', async () => {
    serviceWith();
    fence.open('verify', '100:100:', 'marker-1');
    let passed = false;
    void fence.whenPassed().then((streamPassed) => {
      passed = streamPassed;
    });

    // A committed transaction waits in the flush buffer for the window of the one before it to end.
    await begin('0/90');
    await handleDataMessage('0/80', mockDmlMessage('update', 'usr-0'));
    await commit('0/98');
    await begin('0/B0');
    await handleDataMessage('0/A0', mockDmlMessage('update', 'usr-1'));
    await commit('0/B8');
    await marker('marker-1');
    await Promise.resolve();

    expect(processFlush).toHaveBeenCalledTimes(2);
    expect(passed).toBe(true);
  });

  it('must not tell the fence when the subscription ended while it flushed: what was pending is read again', async () => {
    serviceWith();
    fence.open('verify', '100:100:', 'marker-1');
    let passed = false;
    void fence.whenPassed().then((streamPassed) => {
      passed = streamPassed;
    });
    let release: () => void = () => {};
    vi.mocked(processFlush).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );

    await begin('0/B0');
    await handleDataMessage('0/A0', mockDmlMessage('update', 'usr-1'));
    await commit('0/B8');
    const handled = marker('marker-1');
    // The loop starts the next subscription: the flush in flight is waited for.
    const reset = resetBuffers();
    release();
    await Promise.all([handled, reset]);
    await Promise.resolve();

    expect(passed).toBe(false);
  });
});

describe('handleDataMessage: a message it cannot handle', () => {
  it('fails the subscription at that position: the stream is read again, nothing is dropped', async () => {
    const { stop } = serviceWith();
    mocked.mockImplementationOnce(() => {
      throw new Error('column "payload" has a value the parser cannot read');
    });

    await handleDataMessage('0/30', mockDmlMessage('insert', 'usr-1'));

    expect(stop).toHaveBeenCalledTimes(1);
    expect(replicationState.failure).toMatchObject({ position: '0/30' });
  });

  it('must not acknowledge a later position after the failure, for a flush of what the service still delivers', async () => {
    vi.useFakeTimers();
    try {
      const { acknowledge } = serviceWith();
      mocked.mockImplementationOnce(() => {
        throw new Error('unreadable');
      });
      await handleDataMessage('0/30', mockDmlMessage('insert', 'usr-1'));

      // The service is still delivering what it had queued: none of it is taken, flushed or acknowledged.
      await begin('0/90');
      await handleDataMessage('0/40', mockDmlMessage('insert', 'usr-2'));
      await commit('0/98');
      await vi.runAllTimersAsync();

      expect(processFlush).not.toHaveBeenCalled();
      expect(acknowledge).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('must not forget the failure when a flush that was already running ends after it', async () => {
    vi.useFakeTimers();
    try {
      const { acknowledge } = serviceWith();
      let release: () => void = () => {};
      // Reset first: a held flush that another test queued and never started would take this one's place.
      vi.mocked(processFlush)
        .mockReset()
        .mockImplementationOnce(
          () =>
            new Promise<void>((resolve) => {
              release = resolve;
            }),
        );
      // The window ends and its flush starts: it waits for the API.
      await begin('0/90');
      await handleDataMessage('0/10', mockDmlMessage('insert', 'usr-1'));
      await commit('0/98');
      await vi.advanceTimersByTimeAsync(resourceLimits.buffers.flushWindowMs);
      expect(processFlush).toHaveBeenCalledOnce();

      // The next message fails while that flush runs, and the flush ends after it.
      mocked.mockImplementationOnce(() => {
        throw new Error('unreadable');
      });
      await handleDataMessage('0/30', mockDmlMessage('insert', 'usr-2'));
      release();
      await vi.runAllTimersAsync();

      expect(acknowledge).not.toHaveBeenCalled();
      expect(replicationState.failure).toMatchObject({ position: '0/30' });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('handleDataMessage: a bulk transaction', () => {
  // As the migrate companion writes it, as the owner: only the owner may write the table.
  const markerRow = (label: string) => handleDataMessage('0/C0', dmlMessage('insert', 'sync_bulk_markers', { id: 'marker-1', label }));

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('records none of its changes: the pending flush goes first, then one rebuild naming the transaction, then its commit is acknowledged', async () => {
    const { acknowledge } = serviceWith();

    // A committed transaction waits in the flush buffer for the window of the one before it to end.
    await begin('0/90');
    await handleDataMessage('0/80', mockDmlMessage('update', 'usr-0'));
    await commit('0/98');
    await begin('0/B0');
    await handleDataMessage('0/A0', mockDmlMessage('update', 'usr-1'));
    await commit('0/B8');

    await begin('0/D0');
    await markerRow('migrate:20261109_backfill');
    mocked.mockClear();
    for (const id of ['usr-2', 'usr-3', 'usr-4']) await handleDataMessage('0/D1', mockDmlMessage('update', id));
    // The marker of the next migration in the same transaction is no tracked change.
    await markerRow('migrate:20261110_backfill');
    await commit('0/D8');

    expect(mocked).not.toHaveBeenCalled();
    expect(processFlush).toHaveBeenCalledTimes(2);
    const committedAt = new Date(0).toISOString();
    expect(rebuildBooks).toHaveBeenCalledExactlyOnceWith('bulk_write', {
      error: 'migrate:20261109_backfill',
      xid: 7,
      discardedChanges: { tasks: 3 },
      unrecordedFrom: committedAt,
      unrecordedUntil: committedAt,
    });
    expect(vi.mocked(processFlush).mock.invocationCallOrder[1]).toBeLessThan(vi.mocked(rebuildBooks).mock.invocationCallOrder[0]);
    expect(acknowledge.mock.calls).toEqual([['0/98'], ['0/B8'], ['0/D8']]);
    expect(replicationState.lastAckedLsn).toBe('0/D8');
  });

  it('rebuilds nothing for a declared transaction without a tracked change, and still acknowledges it', async () => {
    const { acknowledge } = serviceWith();

    await begin('0/D0');
    await markerRow('migrate:20261109_schema_only');
    await commit('0/D8');

    expect(rebuildBooks).not.toHaveBeenCalled();
    expect(acknowledge.mock.calls).toEqual([['0/D8']]);
  });

  it('records a transaction whose marker row is not its first change', async () => {
    serviceWith();

    await begin('0/D0');
    await handleDataMessage('0/D1', mockDmlMessage('update', 'usr-2'));
    await markerRow('migrate:late');
    await commit('0/D8');
    await vi.runAllTimersAsync();

    expect(rebuildBooks).not.toHaveBeenCalled();
    expect(processFlush).toHaveBeenCalledOnce();
  });

  // Any login can emit a logical message: one that declared a transaction bulk hid the writes that followed it.
  it('records the changes of a transaction that emits the bulk message of the previous release and writes no marker row', async () => {
    serviceWith();

    await begin('0/D0');
    await handleDataMessage('0/C1', {
      tag: 'message',
      prefix: 'sync-bulk',
      transactional: true,
      content: new TextEncoder().encode('forged'),
    } as never);
    await handleDataMessage('0/D1', mockDmlMessage('insert', 'mem-1'));
    await commit('0/D8');
    await vi.runAllTimersAsync();

    expect(rebuildBooks).not.toHaveBeenCalled();
    expect(processFlush).toHaveBeenCalledOnce();
    const [[transactions]] = vi.mocked(processFlush).mock.calls;
    expect(transactions.flat().map((item) => ('result' in item ? item.result.activity.subjectId : 'event'))).toEqual(['gen-abc123']);
  });
});

describe('handleDataMessage: a message of the API that does not hold', () => {
  const apiMessage = (prefix: string, body: string, transactional: boolean) =>
    handleDataMessage('0/C0', { tag: 'message', prefix, transactional, messageLsn: '0/C0', content: new TextEncoder().encode(body) } as never);

  const context = {
    source: 'request',
    actorId: '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
    proofType: 'session',
    proofId: 'session-1',
    requestId: '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c',
    traceId: null,
    context: null,
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('drops a forged or malformed one with a warning, and records the change that follows', async () => {
    serviceWith();
    const warn = vi.spyOn(log, 'warn');
    const refusedBefore = metrics.refusedMessages;

    // Anyone with the API's SQL role can emit these: a context outside a transaction, one that is no JSON, and a
    // security event without its moment.
    await apiMessage(activityContextPrefix, JSON.stringify(context), false);
    await begin('0/D0');
    await apiMessage(activityContextPrefix, '{"source": "request",', true);
    await handleDataMessage('0/D1', mockDmlMessage('update', 'usr-1'));
    await commit('0/D8');
    await apiMessage(securityEventPrefix, JSON.stringify({ ...context, type: 'auth.sign_in', category: 'auth', outcome: 'failed' }), false);
    await vi.runAllTimersAsync();

    expect(metrics.refusedMessages - refusedBefore).toBe(3);
    expect(warn.mock.calls.map(([, details]) => (details as { prefix: string }).prefix)).toEqual([
      activityContextPrefix,
      activityContextPrefix,
      securityEventPrefix,
    ]);
    expect(flushHasFailed()).toBe(false);
    // The change alone is recorded, with the actor its row names.
    expect(processFlush).toHaveBeenCalledOnce();
    const [[transactions]] = vi.mocked(processFlush).mock.calls;
    expect(transactions.flat().map((item) => ('result' in item ? item.result.activity.actorId : 'event'))).toEqual(['user-1']);
    warn.mockRestore();
  });
});
