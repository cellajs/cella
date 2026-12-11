// review status:unreviewed

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { acknowledge, api } = vi.hoisted(() => ({
  acknowledge: vi.fn(async (_lsn: string) => true),
  api: { awaySince: null as Date | null },
}));

vi.mock('pg-logical-replication', async () => {
  const { EventEmitter } = await import('node:events');
  class LogicalReplicationService extends EventEmitter {
    acknowledge = acknowledge;
  }
  return { LogicalReplicationService, PgoutputPlugin: class {} };
});

vi.mock('../lib/db', () => ({ cdcDb: { execute: vi.fn() }, sslCa: undefined }));
vi.mock('../pipeline/record-flush', () => ({ recordAndHandOver: vi.fn() }));

vi.mock('../network/websocket-client', () => ({
  wsClient: {
    isConnected: () => api.awaySince === null,
    get apiAwaySince() {
      return api.awaySince;
    },
  },
}));

const { createReplicationClient } = await import('../pipeline/replication');
const { replicationState } = await import('../lib/replication-state');

const { collectMessage, resetBuffers } = await import('../pipeline/collect-message');
const { recordAndHandOver } = await import('../pipeline/record-flush');
const { dmlMessage } = await import('./factories');

// Two ticks: the idle check runs once the turn of the keepalive is over.
const settle = async () => {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
};

/** A replication client that holds the subscription, as the loop sets it. */
const subscribe = () => {
  const client = createReplicationClient();
  replicationState.client = client;
  return client;
};

describe('a keepalive from Postgres', () => {
  beforeEach(async () => {
    replicationState.reset();
    await resetBuffers();
    acknowledge.mockClear();
    api.awaySince = null;
  });

  it.each([
    { asked: true, case: 'when Postgres asks for a reply' },
    { asked: false, case: 'when it does not' },
  ])('acknowledges nothing while CDC is busy, $case: the status timer keeps the connection', async ({ asked }) => {
    const client = subscribe();
    replicationState.lastAckedLsn = '0/AB';
    // A source transaction is open: the keepalive position lies past what CDC has recorded.
    await collectMessage('0/100', { tag: 'begin', xid: 7, commitLsn: '0/1E0', commitTime: BigInt(0) });
    client.emit('heartbeat', '0/1F0', Date.now(), asked);
    await settle();

    expect(acknowledge).not.toHaveBeenCalled();
    expect(replicationState.lastKeepaliveLsn).toBe('0/1F0');
  });

  describe('to an idle CDC process', () => {
    it.each([
      { case: 'acknowledges the keepalive position itself', acked: '0/AB', keepalive: '0/1F0' },
      { case: 'acknowledges it before anything else was acknowledged', acked: null, keepalive: '2/0' },
    ])('$case', async ({ acked, keepalive }) => {
      const client = subscribe();
      replicationState.lastAckedLsn = acked;
      client.emit('heartbeat', keepalive, Date.now(), true);
      await settle();

      expect(acknowledge).toHaveBeenCalledTimes(1);
      expect(acknowledge).toHaveBeenCalledWith(keepalive);
      expect(replicationState.lastAckedLsn).toBe(keepalive);
    });

    it('must not move the acknowledged position backwards for a keepalive behind it', async () => {
      const client = subscribe();
      replicationState.lastAckedLsn = '0/2F0';
      client.emit('heartbeat', '0/1F0', Date.now(), true);
      await settle();

      expect(acknowledge).not.toHaveBeenCalled();
      expect(replicationState.lastAckedLsn).toBe('0/2F0');
    });

    it('holds the position while a transaction is open, then acknowledges it at the commit', async () => {
      const client = subscribe();
      replicationState.lastAckedLsn = '0/AB';
      await collectMessage('0/100', { tag: 'begin', xid: 7, commitLsn: '0/1E0', commitTime: BigInt(0) });
      client.emit('heartbeat', '0/1F0', Date.now(), true);
      await settle();

      expect(acknowledge).not.toHaveBeenCalled();

      await collectMessage('0/1E0', { tag: 'commit', commitEndLsn: '0/1E0' } as never);
      await settle();

      expect(acknowledge.mock.calls).toEqual([['0/1F0']]);
    });

    it('acknowledges past a source transaction whose rows CDC drops entirely, with one acknowledgement', async () => {
      const client = subscribe();
      replicationState.lastAckedLsn = '0/AB';
      // Two rows of a table outside the registry: the parser drops both, and nothing reaches a flush.
      await collectMessage('0/B0', { tag: 'begin', xid: 9, commitLsn: '0/E0', commitTime: BigInt(0) });
      await collectMessage('0/C0', dmlMessage('update', 'not_tracked', { id: 'row-1' }));
      await collectMessage('0/D0', dmlMessage('update', 'not_tracked', { id: 'row-2' }));
      await collectMessage('0/E0', { tag: 'commit', commitEndLsn: '0/E0' } as never);
      await settle();
      expect(acknowledge).not.toHaveBeenCalled();

      // Postgres has sent everything: its keepalive lies past the commit.
      client.emit('heartbeat', '0/1F0', Date.now(), false);
      await settle();

      expect(acknowledge.mock.calls).toEqual([['0/1F0']]);
    });

    it('must not acknowledge a keepalive past messages of the same socket read that still wait for their handler', async () => {
      const client = subscribe();
      replicationState.lastAckedLsn = '0/AB';
      let release: () => void = () => {};
      vi.mocked(recordAndHandOver).mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
          }),
      );
      // The client announces the keepalive of a socket read at once; its data messages follow with no event-loop turn.
      client.emit('heartbeat', '0/1F0', Date.now(), false);
      await collectMessage('0/B0', { tag: 'commit', commitEndLsn: '0/B0' } as never);
      await collectMessage('0/C0', { tag: 'begin', xid: 9, commitLsn: '0/E0', commitTime: BigInt(0) });
      await collectMessage('0/D0', dmlMessage('insert', 'attachments', { id: 'att-1' }));
      await collectMessage('0/E0', { tag: 'commit', commitEndLsn: '0/E0' } as never);
      await settle();

      // The transaction's flush still records: 0/1F0 would acknowledge past it, and a crash now would lose it.
      expect(acknowledge).not.toHaveBeenCalledWith('0/1F0');
      release();
      await settle();
    });

    it('forgets the keepalive position of a stream that ended', async () => {
      subscribe();
      replicationState.lastAckedLsn = '0/AB';
      replicationState.lastKeepaliveLsn = '0/1F0';

      // A new subscription reads again from the acknowledged position: its first message has nothing to record.
      await resetBuffers();
      await collectMessage('0/B0', { tag: 'commit', commitEndLsn: '0/B0' } as never);
      await settle();

      expect(acknowledge).not.toHaveBeenCalled();
    });

    it('acknowledges the keepalive position while the API is away: nothing was read, so nothing can be lost', async () => {
      const client = subscribe();
      api.awaySince = new Date();
      replicationState.lastAckedLsn = '0/AB';
      client.emit('heartbeat', '0/1F0', Date.now(), true);
      await settle();

      expect(acknowledge).toHaveBeenCalledWith('0/1F0');
    });

    it('ends the failure of a deploy on the keepalive that opens its first stream, also on a quiet database', async () => {
      // A new process: the slot was still held when it first subscribed, and nothing is written afterwards.
      const client = subscribe();
      replicationState.recordFailure(null, new Error('replication slot "cdc_slot" is active for PID 4242'));
      client.emit('heartbeat', '0/1F0', Date.now(), false);
      await settle();

      expect(acknowledge.mock.calls).toEqual([['0/1F0']]);
      expect(replicationState.failure).toBeNull();
    });

    it("must not end a failure on the keepalive that opens a stream at the slot's position, ahead of the change it delivers again", async () => {
      const client = subscribe();
      replicationState.lastAckedLsn = '0/1F0';
      replicationState.recordFailure('0/200', new Error('null value in column "organization_id"'));
      client.emit('heartbeat', '0/1F0', Date.now(), false);
      await settle();

      expect(acknowledge).not.toHaveBeenCalled();
      expect(replicationState.failure).toMatchObject({ position: '0/200' });
    });

    it('must not end a failure while a transaction is open', async () => {
      const client = subscribe();
      replicationState.lastAckedLsn = '0/AB';
      replicationState.recordFailure('0/100', new Error('null value in column "organization_id"'));
      await collectMessage('0/100', { tag: 'begin', xid: 7, commitLsn: '0/1E0', commitTime: BigInt(0) });
      client.emit('heartbeat', '0/1F0', Date.now(), false);
      await settle();
      expect(replicationState.failure).toMatchObject({ position: '0/100' });
    });

    it('keeps no position a stopped client did not send', async () => {
      const client = subscribe();
      replicationState.lastAckedLsn = '0/AB';
      acknowledge.mockResolvedValueOnce(false);
      client.emit('heartbeat', '0/1F0', Date.now(), false);
      await settle();

      expect(acknowledge).toHaveBeenCalledWith('0/1F0');
      expect(replicationState.lastAckedLsn).toBe('0/AB');
    });
  });
});

describe('replication status timer', () => {
  beforeEach(async () => {
    replicationState.reset();
    await resetBuffers();
    acknowledge.mockClear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('repeats the last acknowledged position while a flush holds the stream, so Postgres keeps the connection', async () => {
    subscribe();
    replicationState.lastAckedLsn = '0/AB';
    // A transaction stays open and nothing is read: without the timer Postgres would hear nothing meanwhile.
    await collectMessage('0/100', { tag: 'begin', xid: 7, commitLsn: '0/1E0', commitTime: BigInt(0) });

    await vi.advanceTimersByTimeAsync(35_000);

    expect(acknowledge.mock.calls.map(([lsn]) => lsn)).toEqual(['0/AB', '0/AB', '0/AB']);
  });

  it('repeats 0/0 before anything was acknowledged, which leaves the slot where it is', async () => {
    subscribe();

    await vi.advanceTimersByTimeAsync(10_000);

    expect(acknowledge.mock.calls).toEqual([['0/00000000']]);
  });

  it('must not go on for a client that was replaced', async () => {
    subscribe();
    replicationState.lastAckedLsn = '0/AB';
    subscribe();
    acknowledge.mockClear();

    await vi.advanceTimersByTimeAsync(10_000);

    // One update, from the client that holds the subscription now.
    expect(acknowledge).toHaveBeenCalledTimes(1);
  });
});
