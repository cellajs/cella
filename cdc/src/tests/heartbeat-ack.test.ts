// review:unreviewed

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const acknowledge = vi.hoisted(() => vi.fn(async (_lsn: string) => true));

vi.mock('pg-logical-replication', async () => {
  const { EventEmitter } = await import('node:events');
  class LogicalReplicationService extends EventEmitter {
    acknowledge = acknowledge;
  }
  return { LogicalReplicationService, PgoutputPlugin: class {} };
});

vi.mock('../lib/db', () => ({ cdcDb: { execute: vi.fn() }, sslCa: undefined }));
vi.mock('../pipeline/record-flush', () => ({ recordFlush: vi.fn() }));

vi.mock('../network/websocket-client', () => ({ wsClient: {} }));

const { createReplicationClient } = await import('../pipeline/replication');
const { replicationState } = await import('../lib/replication-state');

const { collectMessage, resetBuffers } = await import('../pipeline/collect-message');
const { recordFlush } = await import('../pipeline/record-flush');
const { resourceLimits } = await import('../constants');
const { dmlMessage } = await import('./factories');

/** One turn of the status timer. */
const nextStatus = () => vi.advanceTimersByTimeAsync(resourceLimits.replication.statusIntervalMs);

const acknowledged = () => acknowledge.mock.calls.map(([lsn]) => lsn);

/** A replication client that holds the subscription, as the loop sets it. */
const subscribe = () => {
  const client = createReplicationClient();
  replicationState.client = client;
  return client;
};

const begin = () => collectMessage('0/100', { tag: 'begin', xid: 7, commitLsn: '0/1E0', commitTime: BigInt(0) });
const commit = () => collectMessage('0/1E0', { tag: 'commit', flags: 0, commitLsn: '0/1D8', commitEndLsn: '0/1E0', commitTime: BigInt(0) });

beforeEach(async () => {
  vi.useFakeTimers();
  replicationState.reset();
  await resetBuffers();
  acknowledge.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the status timer of an idle CDC process', () => {
  it.each([
    { case: 'acknowledges the keepalive position', acked: '0/AB', keepalive: '0/1F0' },
    { case: 'acknowledges it before anything else was acknowledged', acked: null, keepalive: '2/0' },
  ])('$case', async ({ acked, keepalive }) => {
    const client = subscribe();
    replicationState.lastAckedLsn = acked;
    client.emit('heartbeat', keepalive, Date.now(), true);
    await nextStatus();

    expect(acknowledged()).toEqual([keepalive]);
    expect(replicationState.lastAckedLsn).toBe(keepalive);
  });

  it('must not move the acknowledged position backwards for a keepalive behind it', async () => {
    const client = subscribe();
    replicationState.lastAckedLsn = '0/2F0';
    client.emit('heartbeat', '0/1F0', Date.now(), true);
    await nextStatus();

    expect(acknowledged()).toEqual(['0/2F0']);
  });

  it('repeats 0/0 before anything was acknowledged, which leaves the slot where it is', async () => {
    subscribe();
    await nextStatus();

    expect(acknowledged()).toEqual(['0/00000000']);
    expect(replicationState.lastAckedLsn).toBeNull();
  });

  it('forgets the keepalive position of a stream that ended', async () => {
    subscribe();
    replicationState.lastAckedLsn = '0/AB';
    replicationState.lastKeepaliveLsn = '0/1F0';
    await resetBuffers();
    await nextStatus();

    expect(acknowledged()).toEqual(['0/AB']);
  });

  it('keeps no position a stopped client did not send', async () => {
    const client = subscribe();
    replicationState.lastAckedLsn = '0/AB';
    acknowledge.mockResolvedValueOnce(false);
    client.emit('heartbeat', '0/1F0', Date.now(), false);
    await nextStatus();

    expect(acknowledged()).toEqual(['0/1F0']);
    expect(replicationState.lastAckedLsn).toBe('0/AB');
  });

  it('ends the failure of a deploy on the keepalive that opens its first stream, also on a quiet database', async () => {
    // A new process: the slot was still held when it first subscribed, and nothing is written afterwards.
    const client = subscribe();
    replicationState.recordFailure(null, new Error('replication slot "cdc_slot" is active for PID 4242'));
    client.emit('heartbeat', '0/1F0', Date.now(), false);
    await nextStatus();

    expect(replicationState.failure).toBeNull();
  });

  it("must not end a failure on the keepalive that opens a stream at the slot's position, ahead of the change it delivers again", async () => {
    const client = subscribe();
    replicationState.lastAckedLsn = '0/1F0';
    replicationState.recordFailure('0/200', new Error('null value in column "organization_id"'));
    client.emit('heartbeat', '0/1F0', Date.now(), false);
    await nextStatus();

    expect(replicationState.failure).toMatchObject({ position: '0/200' });
  });
});

describe('the status timer of a busy CDC process', () => {
  it('repeats the acknowledged position and keeps the failure while a source transaction is open, then acknowledges the keepalive', async () => {
    const client = subscribe();
    replicationState.lastAckedLsn = '0/AB';
    replicationState.recordFailure('0/100', new Error('null value in column "organization_id"'));
    await begin();
    client.emit('heartbeat', '0/1F0', Date.now(), true);
    await nextStatus();
    await nextStatus();

    expect(acknowledged()).toEqual(['0/AB', '0/AB']);
    expect(replicationState.failure).toMatchObject({ position: '0/100' });

    await commit();
    await nextStatus();
    expect(acknowledged()).toEqual(['0/AB', '0/AB', '0/1F0']);
    expect(replicationState.failure).toBeNull();
  });

  it('must not acknowledge a keepalive while a flush records: a crash then loses the flush', async () => {
    const client = subscribe();
    replicationState.lastAckedLsn = '0/AB';
    let release: () => void = () => {};
    vi.mocked(recordFlush).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    client.emit('heartbeat', '0/1F0', Date.now(), false);
    await begin();
    await collectMessage('0/D0', dmlMessage('insert', 'attachments', { id: 'att-1' }));
    await commit();
    await nextStatus();
    expect(recordFlush).toHaveBeenCalledOnce();
    expect(acknowledged()).toEqual(['0/AB']);

    release();
    await nextStatus();
    expect(acknowledged()).toEqual(['0/AB', '0/1E0', '0/1F0']);
  });

  it('must not go on for a client that was replaced', async () => {
    subscribe();
    replicationState.lastAckedLsn = '0/AB';
    subscribe();
    await nextStatus();

    // One status, from the client that holds the subscription now.
    expect(acknowledged()).toEqual(['0/AB']);
  });
});
