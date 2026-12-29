// review:unreviewed

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Mocks must precede the import of the module under test.
vi.mock('../pipeline/record-flush', () => ({ recordFlush: vi.fn() }));
vi.mock('../pipeline/sync-counters', () => ({ rebuildSyncCounters: vi.fn(async () => {}) }));

vi.mock('../pipeline/parse-message', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../pipeline/parse-message')>()),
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
      actorId: 'user-1',
      changedFields: null,
    },
    rowData: { id: 'gen-abc123' },
    oldRowData: null,
    tableMeta: { kind: 'entity', type: 'task', table: {} },
  })),
}));

import { actPrefix, provenancePrefix } from 'shared/sync/replication-constants';
import { resourceLimits } from '../constants';
import { fence } from '../lib/fence';
import { log } from '../lib/pino';
import { replicationState } from '../lib/replication-state';
import { collectMessage, flushHasFailed, resetBuffers } from '../pipeline/collect-message';
import { dmlMessage } from './factories';

const { parseMessage } = await import('../pipeline/parse-message');
const mocked = vi.mocked(parseMessage);
const { recordFlush } = await import('../pipeline/record-flush');
const { rebuildSyncCounters } = await import('../pipeline/sync-counters');

const mockDmlMessage = (tag: 'insert' | 'update' | 'delete', id: string) => dmlMessage(tag, 'tasks', { id, organization_id: 'org-1' });

const begin = (commitLsn: string) => collectMessage(commitLsn, { tag: 'begin', xid: 7, commitLsn, commitTime: BigInt(0) });
const commit = (commitEndLsn: string) => collectMessage(commitEndLsn, { tag: 'commit', commitEndLsn } as never);

/** A replication client that takes every acknowledgement, as an open subscription does. */
const serviceWith = (acknowledge = vi.fn(async () => true)) => {
  const stop = vi.fn(async () => {});
  replicationState.client = { acknowledge, stop } as unknown as typeof replicationState.client;
  return { acknowledge, stop };
};

beforeEach(async () => {
  replicationState.reset();
  await resetBuffers();
  vi.clearAllMocks();
});

describe('collectMessage: a CDC process that is behind', () => {
  it('measures how far it is behind from the commit time of the transaction it reads', async () => {
    // As the replication client reports it: microseconds since the Unix epoch.
    const commitTime = BigInt(Date.now() - 15_000) * 1000n;

    await collectMessage('0/1', { tag: 'begin', xid: 7, commitLsn: '0/9', commitTime });

    expect(replicationState.lagMs).toBeGreaterThanOrEqual(15_000);
    expect(replicationState.lagMs).toBeLessThan(20_000);
  });
});

describe('collectMessage: a change the parser drops', () => {
  it('acknowledges nothing for it: the idle acknowledgement moves the slot past it', async () => {
    const { acknowledge } = serviceWith();

    await begin('0/90');
    mocked.mockReturnValueOnce(null);
    await collectMessage('0/7', mockDmlMessage('insert', 'usr-1'));

    // A position inside a source transaction acknowledges nothing a slot can use.
    expect(acknowledge).not.toHaveBeenCalled();
    expect(replicationState.lastAckedLsn).toBeNull();
    expect(recordFlush).not.toHaveBeenCalled();
  });
});

describe('collectMessage: what a flush acknowledges', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('acknowledges the end of the commit of the last source transaction of a flush', async () => {
    const { acknowledge } = serviceWith();

    // The first transaction is flushed at once: the next two wait for the rest of its window.
    await begin('0/80');
    await collectMessage('0/05', mockDmlMessage('insert', 'usr-0'));
    await commit('0/88');
    await begin('0/90');
    await collectMessage('0/10', mockDmlMessage('insert', 'usr-1'));
    await commit('0/98');
    await begin('0/A0');
    await collectMessage('0/20', mockDmlMessage('insert', 'usr-2'));
    await commit('0/A8');
    await vi.runAllTimersAsync();

    // The second flush holds two source transactions; its last change, 0/20, lies before their last commit, 0/A8.
    expect(recordFlush).toHaveBeenCalledTimes(2);
    expect(acknowledge.mock.calls).toEqual([['0/88'], ['0/A8']]);
    expect(replicationState.lastAckedLsn).toBe('0/A8');
  });

  it('must not move the acknowledged position backwards from one flush to the next', async () => {
    const { acknowledge } = serviceWith();

    // A long transaction wrote first and committed last: its changes lie before the commit of the short one.
    await begin('0/90');
    await collectMessage('0/50', mockDmlMessage('insert', 'usr-1'));
    await commit('0/98');
    await vi.runAllTimersAsync();
    await begin('0/200');
    await collectMessage('0/10', mockDmlMessage('insert', 'usr-2'));
    await commit('0/208');
    await vi.runAllTimersAsync();

    // By the positions of the changes the second acknowledgement would be 0/10, behind the first.
    expect(acknowledge.mock.calls).toEqual([['0/98'], ['0/208']]);
  });

  it('forgets the failure it was reading again from once a flush is recorded', async () => {
    serviceWith();
    replicationState.recordFailure('0/10', new Error('rejected'));

    await begin('0/90');
    await collectMessage('0/10', mockDmlMessage('insert', 'usr-1'));
    await commit('0/98');
    await vi.runAllTimersAsync();

    expect(replicationState.failure).toBeNull();
  });
});

describe("collectMessage: a change's place in its transaction", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const flushed = () =>
    vi
      .mocked(recordFlush)
      .mock.calls.flatMap(([transactions]) => transactions.flat().flatMap((item) => ('result' in item ? [`${item.commitLsn}#${item.index}`] : [])));

  it('gives each change its transaction commit position and its index there', async () => {
    await begin('0/90');
    // A COPY writes a page of rows in one WAL record: each arrives with that record's LSN, and its own index.
    for (const id of ['usr-1', 'usr-2', 'usr-3']) await collectMessage('0/10', mockDmlMessage('insert', id));
    await commit('0/90');
    await begin('0/A0');
    await collectMessage('0/20', mockDmlMessage('insert', 'usr-4'));
    await commit('0/A0');
    await vi.runAllTimersAsync();

    expect(flushed()).toEqual(['0/90#0', '0/90#1', '0/90#2', '0/A0#0']);
  });

  it('counts a change it skips, so the next one has the same index on every delivery', async () => {
    await begin('0/90');
    mocked.mockReturnValueOnce(null);
    await collectMessage('0/10', mockDmlMessage('insert', 'usr-1'));
    await collectMessage('0/11', mockDmlMessage('insert', 'usr-2'));
    await commit('0/90');
    await vi.runAllTimersAsync();

    expect(flushed()).toEqual(['0/90#1']);
  });

  it('counts from the start again for a new subscription', async () => {
    await begin('0/90');
    await collectMessage('0/10', mockDmlMessage('insert', 'usr-1'));
    // The stream starts over at the acknowledged position and delivers the same transaction again.
    await resetBuffers();
    await begin('0/90');
    await collectMessage('0/10', mockDmlMessage('insert', 'usr-1'));
    await commit('0/90');
    await vi.runAllTimersAsync();

    expect(flushed()).toEqual(['0/90#0']);
  });
});

describe('collectMessage: the message of a recount', () => {
  const fenceMessage = (content: string) =>
    collectMessage('0/C0', { tag: 'message', prefix: 'sync-fence', content: new TextEncoder().encode(content) } as never);

  afterEach(() => {
    fence.close();
  });

  it('flushes what came before it, then tells the fence the stream has passed', async () => {
    serviceWith();
    fence.open('verify', '100:100:', 'fence-1', null);
    let passed = false;
    void fence.whenPassed().then((streamPassed) => {
      passed = streamPassed;
    });

    // A committed transaction waits in the flush buffer for the window of the one before it to end.
    await begin('0/90');
    await collectMessage('0/80', mockDmlMessage('update', 'usr-0'));
    await commit('0/98');
    await begin('0/B0');
    await collectMessage('0/A0', mockDmlMessage('update', 'usr-1'));
    await commit('0/B8');
    await fenceMessage('fence-1');
    await Promise.resolve();

    expect(recordFlush).toHaveBeenCalledTimes(2);
    expect(passed).toBe(true);
  });

  it('must not tell the fence when the subscription ended while it flushed: what was pending is read again', async () => {
    serviceWith();
    fence.open('verify', '100:100:', 'fence-1', null);
    let passed = false;
    void fence.whenPassed().then((streamPassed) => {
      passed = streamPassed;
    });
    let release: () => void = () => {};
    vi.mocked(recordFlush).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );

    await begin('0/B0');
    await collectMessage('0/A0', mockDmlMessage('update', 'usr-1'));
    await commit('0/B8');
    const handled = fenceMessage('fence-1');
    // The loop starts the next subscription: the flush in flight is waited for.
    const reset = resetBuffers();
    release();
    await Promise.all([handled, reset]);
    await Promise.resolve();

    expect(passed).toBe(false);
  });
});

describe('collectMessage: a message it cannot handle', () => {
  it('fails the subscription at that position: the stream is read again, nothing is dropped', async () => {
    const { stop } = serviceWith();
    mocked.mockImplementationOnce(() => {
      throw new Error('column "payload" has a value the parser cannot read');
    });

    await collectMessage('0/30', mockDmlMessage('insert', 'usr-1'));

    expect(stop).toHaveBeenCalledTimes(1);
    expect(replicationState.failure).toMatchObject({ position: '0/30' });
  });

  it('must not acknowledge a later position after the failure, for a flush of what the replication client still delivers', async () => {
    vi.useFakeTimers();
    try {
      const { acknowledge } = serviceWith();
      mocked.mockImplementationOnce(() => {
        throw new Error('unreadable');
      });
      await collectMessage('0/30', mockDmlMessage('insert', 'usr-1'));

      // The replication client still delivers what it had queued.
      await begin('0/90');
      await collectMessage('0/40', mockDmlMessage('insert', 'usr-2'));
      await commit('0/98');
      await vi.runAllTimersAsync();

      expect(recordFlush).not.toHaveBeenCalled();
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
      vi.mocked(recordFlush)
        .mockReset()
        .mockImplementationOnce(
          () =>
            new Promise<void>((resolve) => {
              release = resolve;
            }),
        );
      // The window ends and its flush starts: it waits for the API.
      await begin('0/90');
      await collectMessage('0/10', mockDmlMessage('insert', 'usr-1'));
      await commit('0/98');
      await vi.advanceTimersByTimeAsync(resourceLimits.buffers.flushWindowMs);
      expect(recordFlush).toHaveBeenCalledOnce();

      mocked.mockImplementationOnce(() => {
        throw new Error('unreadable');
      });
      await collectMessage('0/30', mockDmlMessage('insert', 'usr-2'));
      release();
      await vi.runAllTimersAsync();

      expect(acknowledge).not.toHaveBeenCalled();
      expect(replicationState.failure).toMatchObject({ position: '0/30' });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('collectMessage: a bulk transaction', () => {
  // As the migrate companion writes it, as `admin_role`, the only role that may write the table.
  const bulkWriteRow = (label: string) => collectMessage('0/C0', dmlMessage('insert', 'sync_bulk_writes', { id: 'bulk-1', label }));

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('records none of its changes: the pending flush goes first, then one rebuild identifying the transaction, then its commit is acknowledged', async () => {
    const { acknowledge } = serviceWith();

    // A committed transaction waits in the flush buffer for the window of the one before it to end.
    await begin('0/90');
    await collectMessage('0/80', mockDmlMessage('update', 'usr-0'));
    await commit('0/98');
    await begin('0/B0');
    await collectMessage('0/A0', mockDmlMessage('update', 'usr-1'));
    await commit('0/B8');

    await begin('0/D0');
    await bulkWriteRow('migrate:20261109_backfill');
    mocked.mockClear();
    for (const id of ['usr-2', 'usr-3', 'usr-4']) await collectMessage('0/D1', mockDmlMessage('update', id));
    // The row of the next migration in the same transaction is no captured change.
    await bulkWriteRow('migrate:20261110_backfill');
    await commit('0/D8');

    expect(mocked).not.toHaveBeenCalled();
    expect(recordFlush).toHaveBeenCalledTimes(2);
    const committedAt = new Date(0).toISOString();
    expect(rebuildSyncCounters).toHaveBeenCalledExactlyOnceWith('bulk_write', ['org-1'], {
      error: 'migrate:20261109_backfill',
      xid: 7,
      discardedChanges: { tasks: 3 },
      unrecordedFrom: committedAt,
      unrecordedUntil: committedAt,
    });
    expect(vi.mocked(recordFlush).mock.invocationCallOrder[1]).toBeLessThan(vi.mocked(rebuildSyncCounters).mock.invocationCallOrder[0]);
    expect(acknowledge.mock.calls).toEqual([['0/98'], ['0/B8'], ['0/D8']]);
    expect(replicationState.lastAckedLsn).toBe('0/D8');
  });

  it('rebuilds nothing for a declared transaction without a captured change, and still acknowledges it', async () => {
    const { acknowledge } = serviceWith();

    await begin('0/D0');
    await bulkWriteRow('migrate:20261109_schema_only');
    await commit('0/D8');

    expect(rebuildSyncCounters).not.toHaveBeenCalled();
    expect(acknowledge.mock.calls).toEqual([['0/D8']]);
  });

  it.each([
    { batch: 'only updates rows', tags: ['update', 'update'] as const, rebuilds: 0 },
    { batch: 'creates a row', tags: ['update', 'insert'] as const, rebuilds: 1 },
    { batch: 'deletes a row', tags: ['delete'] as const, rebuilds: 1 },
  ])('rebuilds $rebuilds times for a backfill batch that $batch', async ({ tags, rebuilds }) => {
    const { acknowledge } = serviceWith();

    await begin('0/D0');
    await collectMessage('0/C0', dmlMessage('insert', 'sync_bulk_writes', { id: 'bulk-1', label: 'stored-shape', last_id: 'tsk-9' }));
    for (const tag of tags) await collectMessage('0/D1', mockDmlMessage(tag, 'tsk-1'));
    await commit('0/D8');
    await vi.runAllTimersAsync();

    expect(rebuildSyncCounters).toHaveBeenCalledTimes(rebuilds);
    expect(recordFlush).not.toHaveBeenCalled();
    expect(acknowledge.mock.calls).toEqual([['0/D8']]);
  });

  const inOrganization = (tag: 'insert' | 'update' | 'delete', organizationId: string) =>
    dmlMessage(tag, 'attachments', { id: 'att-1', organization_id: organizationId });
  it.each([
    { of: 'one organization', changes: [inOrganization('insert', 'org-1'), inOrganization('update', 'org-1')], rebuilt: ['org-1'] },
    { of: 'two organizations', changes: [inOrganization('update', 'org-1'), inOrganization('delete', 'org-2')], rebuilt: ['org-1', 'org-2'] },
    {
      of: 'an organization and a user',
      changes: [inOrganization('update', 'org-1'), dmlMessage('update', 'users', { id: 'usr-1' })],
      rebuilt: ['org-1'],
    },
    {
      of: 'an organization row and a tenant row',
      changes: [dmlMessage('update', 'organizations', { id: 'org-1' }), dmlMessage('delete', 'tenants', { id: 'org-2' })],
      rebuilt: ['org-1', 'org-2'],
    },
    { of: 'a user alone', changes: [dmlMessage('update', 'users', { id: 'usr-1' })], rebuilt: null },
    {
      of: 'a backfill batch that creates a row in one of its organizations',
      backfill: true,
      changes: [inOrganization('update', 'org-1'), inOrganization('insert', 'org-2')],
      rebuilt: ['org-2'],
    },
  ])('rebuilds the organizations whose counters $of can move', async ({ backfill = false, changes, rebuilt }) => {
    const { acknowledge } = serviceWith();

    await begin('0/D0');
    await collectMessage(
      '0/C0',
      dmlMessage('insert', 'sync_bulk_writes', { id: 'bulk-1', label: 'stored-shape', last_id: backfill ? 'att-1' : null }),
    );
    for (const change of changes) await collectMessage('0/D1', change);
    await commit('0/D8');

    expect(vi.mocked(rebuildSyncCounters).mock.calls.map(([, organizationIds]) => organizationIds)).toEqual(rebuilt ? [rebuilt] : []);
    expect(acknowledge.mock.calls).toEqual([['0/D8']]);
  });

  it('records a transaction whose bulk write row is not its first change', async () => {
    serviceWith();

    await begin('0/D0');
    await collectMessage('0/D1', mockDmlMessage('update', 'usr-2'));
    await bulkWriteRow('migrate:late');
    await commit('0/D8');
    await vi.runAllTimersAsync();

    expect(rebuildSyncCounters).not.toHaveBeenCalled();
    expect(recordFlush).toHaveBeenCalledOnce();
  });
});

describe('collectMessage: a message of the API that does not hold', () => {
  const apiMessage = (prefix: string, body: string, transactional: boolean) =>
    collectMessage('0/C0', { tag: 'message', prefix, transactional, messageLsn: '0/C0', content: new TextEncoder().encode(body) } as never);

  const provenance = {
    source: 'request',
    actorId: '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
    proofType: 'session',
    proofId: 'session-1',
    requestId: '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c',
    traceId: null,
    sourceDetails: null,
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

    // Anyone with the API's SQL role can emit these: a provenance message outside a transaction, one that is no JSON,
    // and an act without its moment.
    await apiMessage(provenancePrefix, JSON.stringify(provenance), false);
    await begin('0/D0');
    await apiMessage(provenancePrefix, '{"source": "request",', true);
    await collectMessage('0/D1', mockDmlMessage('update', 'usr-1'));
    await commit('0/D8');
    await apiMessage(actPrefix, JSON.stringify({ ...provenance, type: 'auth.sign_in', kind: 'auth', outcome: 'failed' }), false);
    await vi.runAllTimersAsync();

    expect(warn.mock.calls.map(([, details]) => (details as { prefix: string }).prefix)).toEqual([provenancePrefix, provenancePrefix, actPrefix]);
    expect(flushHasFailed()).toBe(false);
    // The change alone is recorded, with the actor its row holds.
    expect(recordFlush).toHaveBeenCalledOnce();
    const [[transactions]] = vi.mocked(recordFlush).mock.calls;
    expect(transactions.flat().map((item) => ('result' in item ? item.result.activity.actorId : 'event'))).toEqual(['user-1']);
    warn.mockRestore();
  });
});
