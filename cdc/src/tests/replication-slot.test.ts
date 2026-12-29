// review:unreviewed

import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { LogicalReplicationService, PgoutputPlugin } from 'pg-logical-replication';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** A stand-in for Postgres; `stale` marks a slot made ahead of its publication. */
const postgres = vi.hoisted(() => ({ reachable: true, slot: true, stale: false, heldByAnother: false, lagBytes: 0, statements: [] as string[] }));

vi.mock('../lib/db', () => {
  const dialect = new PgDialect();
  return {
    cdcDb: {
      execute: async (query: SQL) => {
        const text = dialect.sqlToQuery(query).sql;
        postgres.statements.push(text);
        if (!postgres.reachable) throw new Error('ECONNREFUSED');
        if (text.includes('pg_create_logical_replication_slot')) Object.assign(postgres, { slot: true, stale: false, lagBytes: 0 });
        if (text.includes('pg_drop_replication_slot')) postgres.slot = false;
        if (text.includes('FROM pg_replication_slots'))
          return { rows: postgres.slot ? [{ wal_status: 'reserved', active: postgres.heldByAnother, lag_bytes: String(postgres.lagBytes) }] : [] };
        return { rows: [] };
      },
    },
    sslCa: undefined,
  };
});

vi.mock('../network/websocket-client', () => ({ wsClient: { isConnected: () => true, whenConnected: async () => {}, apiAwaySince: null } }));

vi.mock('#/modules/entities/sync-requests', () => ({ requestSyncCounters: vi.fn(), findSyncCounterRequest: vi.fn() }));

// Full resets have their own tests: here each test passes the loop its own `settle`.
vi.mock('../pipeline/sync-counters', () => ({
  findResetState: vi.fn(async () => ({ lastActivityAt: null, countersAreLost: false })),
  rebuildSyncCounters: vi.fn(),
  loadSyncState: vi.fn(async () => null),
}));

import { resourceLimits } from '../constants';
import { env } from '../env';
import { cdcMetrics } from '../lib/cdc-metrics';
import { log } from '../lib/pino';
import { replicationState } from '../lib/replication-state';
import { gradeHealth } from '../network/health';
import { runBetweenFlushes } from '../pipeline/collect-message';
import { subscribeWithReconnect } from '../pipeline/replication';

const { delaysMs } = resourceLimits.readAgain;
const { stuckUnhealthyMs, walLagUnhealthyBytes } = resourceLimits.health;

const slotIsMissing = Object.assign(new Error('replication slot "cdc_slot" does not exist'), { code: '42704' });

/** Rejects `failures` subscribe() calls with `error`, then stays pending like a live subscription. */
function makeClient(failures: number, error: Error = slotIsMissing): LogicalReplicationService {
  let calls = 0;
  return {
    subscribe: vi.fn(() => {
      calls += 1;
      return calls <= failures ? Promise.reject(error) : new Promise(() => {});
    }),
    stop: vi.fn(async () => {}),
  } as unknown as LogicalReplicationService;
}

const sent = (fragment: string) => postgres.statements.filter((statement) => statement.includes(fragment)).length;
const slotLookups = () => sent('FROM pg_replication_slots');
const slotsMade = () => sent('pg_create_logical_replication_slot');
const slotsDropped = () => sent('pg_drop_replication_slot');

const plugin = {} as PgoutputPlugin;
/** The setup check and full resets have their own tests: here every statement sent concerns the slot. */
const noOtherSteps = { checkSetup: async () => [], settle: async () => {} };

beforeEach(() => {
  vi.useFakeTimers();
  replicationState.reset();
  Object.assign(postgres, { reachable: true, slot: true, stale: false, heldByAnother: false, lagBytes: 0, statements: [] });
  cdcMetrics.lagBytes = null;
});

afterEach(() => {
  // Ends a loop left waiting on a timer.
  replicationState.stopping = true;
  vi.useRealTimers();
});

describe('subscribeWithReconnect: replication slot lifecycle', () => {
  it('stops the client of an attempt that failed before the next one starts', async () => {
    const client = makeClient(1);
    void subscribeWithReconnect(plugin, { createClient: () => client, ...noOtherSteps });
    await vi.advanceTimersByTimeAsync(delaysMs[0] + 10);

    expect(client.stop).toHaveBeenCalledTimes(1);
    expect(client.subscribe).toHaveBeenCalledTimes(2);
  });

  it('is subscribed from the moment it subscribes until that subscription ends', async () => {
    let endSubscription: (error: Error) => void = () => {};
    const client = {
      subscribe: vi.fn(
        () =>
          new Promise((_resolve, reject) => {
            endSubscription = reject;
          }),
      ),
      stop: vi.fn(async () => {}),
    } as unknown as LogicalReplicationService;

    expect(replicationState.subscribed).toBe(false);
    void subscribeWithReconnect(plugin, { createClient: () => client, ...noOtherSteps });
    await vi.advanceTimersByTimeAsync(0);
    expect(replicationState.subscribed).toBe(true);

    endSubscription(new Error('Connection terminated unexpectedly'));
    await vi.advanceTimersByTimeAsync(0);
    expect(replicationState.subscribed).toBe(false);
  });

  it('must not read from a setup that does not match CDC: it reports the problem and tries again', async () => {
    const client = makeClient(0);
    let checks = 0;
    const checkSetup = async () => (++checks < 3 ? ["publication 'cdc_pub' lacks captured tables: attachments"] : []);

    void subscribeWithReconnect(plugin, { createClient: () => client, checkSetup, settle: async () => {} });
    await vi.advanceTimersByTimeAsync(0);

    expect(client.subscribe).not.toHaveBeenCalled();
    expect(replicationState.setupProblems).toEqual(["publication 'cdc_pub' lacks captured tables: attachments"]);

    await vi.advanceTimersByTimeAsync(delaysMs[0] + delaysMs[1] + 10);
    expect(client.subscribe).toHaveBeenCalledTimes(1);
    expect(replicationState.setupProblems).toEqual([]);
  });

  it('must not make a slot ahead of a publication that is missing: such a slot can never be read', async () => {
    postgres.slot = false;
    const client = makeClient(0);
    const checkSetup = async () => ["publication 'cdc_pub' lacks captured tables: attachments, tenants"];

    void subscribeWithReconnect(plugin, { createClient: () => client, checkSetup, settle: async () => {} });
    await vi.advanceTimersByTimeAsync(delaysMs[0] + delaysMs[1] + delaysMs[2]);

    expect(slotsMade()).toBe(0);
    expect(client.subscribe).not.toHaveBeenCalled();
  });

  it('looks for the slot again before every subscribe attempt', async () => {
    const client = makeClient(3);

    void subscribeWithReconnect(plugin, { createClient: () => client, ...noOtherSteps });
    await vi.advanceTimersByTimeAsync(0);
    expect(slotLookups()).toBe(1);

    // A dropped database takes its slots with it.
    await vi.advanceTimersByTimeAsync(delaysMs[0]);
    expect(slotLookups()).toBe(2);

    await vi.advanceTimersByTimeAsync(delaysMs[1]);
    expect(slotLookups()).toBe(3);
  });

  it('makes the slot once the database becomes reachable (CDC started while it was down)', async () => {
    // CDC started while the database is down never replicates if it looks for the slot at startup only.
    postgres.reachable = false;
    postgres.slot = false;
    const client = makeClient(0);

    void subscribeWithReconnect(plugin, { createClient: () => client, ...noOtherSteps });
    await vi.advanceTimersByTimeAsync(0);
    expect(slotLookups()).toBe(1);
    expect(slotsMade()).toBe(0);

    postgres.reachable = true;
    await vi.advanceTimersByTimeAsync(delaysMs[0]);

    expect(slotsMade()).toBe(1);
    expect(client.subscribe).toHaveBeenCalledTimes(1);
  });

  it('must not fight the outgoing CDC process for a slot that already exists', async () => {
    // A rolling deploy keeps the slot in the outgoing CDC process until handoff: subscribe() rejects with 55006 meanwhile.
    const held = Object.assign(new Error('replication slot "cdc_slot" is active for PID 4242'), { code: '55006' });
    const client = makeClient(2, held);

    void subscribeWithReconnect(plugin, { createClient: () => client, ...noOtherSteps });
    await vi.advanceTimersByTimeAsync(delaysMs[0] + delaysMs[1]);

    expect(client.subscribe).toHaveBeenCalledTimes(3);
    expect(slotsMade()).toBe(0);
    expect(slotsDropped()).toBe(0);
    expect(sent('pg_terminate_backend')).toBe(0);
  });
});

describe('subscribeWithReconnect: between two subscriptions', () => {
  // Subscribed ahead of the full resets, a process counted the changes of an interrupted rebuild of the one before it twice.
  it('must not subscribe nor run a full reset while another CDC process reads the slot, and then settles first; waiting is no failure', async () => {
    const order: string[] = [];
    const client = makeClient(0);
    vi.mocked(client.subscribe).mockImplementation(() => {
      order.push('subscribe');
      return new Promise<never>(() => {});
    });
    postgres.heldByAnother = true;

    void subscribeWithReconnect(plugin, { createClient: () => client, checkSetup: async () => [], settle: async () => void order.push('settle') });
    // A deploy holds the slot for seconds.
    await vi.advanceTimersByTimeAsync(20 * delaysMs[0]);
    expect(order).toEqual([]);
    expect(replicationState.failure).toBeNull();

    postgres.heldByAnother = false;
    await vi.advanceTimersByTimeAsync(delaysMs[0]);
    expect(order).toEqual(['settle', 'subscribe']);
  });

  it('must not run a full reset while a flush of the subscription that ended is in flight', async () => {
    // Stands for what holds the buffer: a flush still recording, or a verify taking its snapshot.
    let finish: () => void = () => {};
    void runBetweenFlushes(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const settle = vi.fn(async () => {});
    const client = makeClient(0);

    void subscribeWithReconnect(plugin, { createClient: () => client, checkSetup: async () => [], settle });
    await vi.advanceTimersByTimeAsync(5000);
    const settledMeanwhile = settle.mock.calls.length;
    finish();
    await vi.advanceTimersByTimeAsync(0);

    // A rebuild beside an in-flight flush would count its changes twice.
    expect(settledMeanwhile).toBe(0);
    expect(settle).toHaveBeenCalledOnce();
    expect(client.subscribe).toHaveBeenCalledOnce();
  });
});

describe('subscribeWithReconnect: past the WAL bound', () => {
  beforeEach(() => {
    postgres.lagBytes = walLagUnhealthyBytes;
  });

  it('must not drop a slot past the bound while another CDC process reads it', async () => {
    const held = Object.assign(new Error('replication slot "cdc_slot" is active for PID 4242'), { code: '55006' });
    postgres.heldByAnother = true;

    void subscribeWithReconnect(plugin, { createClient: () => makeClient(Number.POSITIVE_INFINITY, held), ...noOtherSteps });
    await vi.advanceTimersByTimeAsync(stuckUnhealthyMs);

    expect(slotsDropped()).toBe(0);
  });

  // The setup check threw ahead of the slot: a CDC that could never read kept its slot until the WAL filled the disk.
  it('drops it while the setup does not match, and makes a new one with a full reset once it does', async () => {
    let problems = ["publication 'cdc_pub' lacks captured tables: attachments"];
    const settle = vi.fn(async () => {});

    void subscribeWithReconnect(plugin, { createClient: () => makeClient(0), checkSetup: async () => problems, settle });
    await vi.advanceTimersByTimeAsync(0);
    expect(slotsDropped()).toBe(1);
    expect(slotsMade()).toBe(0);

    problems = [];
    await vi.advanceTimersByTimeAsync(delaysMs[0] + 10);
    expect(slotsMade()).toBe(1);
    expect(settle).toHaveBeenCalledExactlyOnceWith(true);
  });
});

describe('subscribeWithReconnect: a slot that predates its publication', () => {
  const slotPredatesPublication = Object.assign(new Error('publication "cdc_pub" does not exist'), { code: '42704' });

  /** A slot made by hand ahead of its publication: every stream of it fails, until the slot is made anew. */
  const staleClient = () => {
    const client = makeClient(0);
    vi.mocked(client.subscribe).mockImplementation(() => (postgres.stale ? Promise.reject(slotPredatesPublication) : new Promise<never>(() => {})));
    return client;
  };

  it('keeps the slot and turns unhealthy, identifying the slot; one an operator drops is made anew with a full reset', async () => {
    postgres.stale = true;
    vi.mocked(log.error).mockClear();
    const client = staleClient();
    const settle = vi.fn(async () => {});

    void subscribeWithReconnect(plugin, { createClient: () => client, checkSetup: async () => [], settle });
    await vi.advanceTimersByTimeAsync(stuckUnhealthyMs + 60_000);

    expect(slotsDropped()).toBe(0);
    expect(sent('pg_terminate_backend')).toBe(0);
    expect(settle).not.toHaveBeenCalledWith(true);
    expect(gradeHealth().status).toBe('unhealthy');
    expect(gradeHealth().reasons).toContain('reading_again');
    expect(vi.mocked(log.error)).toHaveBeenCalledWith(expect.stringContaining(`replication slot '${env.CDC_SLOT_NAME}'`), expect.anything());

    // An operator drops the slot: the next attempt makes a new one and settles the loss before it reads the stream.
    postgres.slot = false;
    const attempts = vi.mocked(client.subscribe).mock.calls.length;
    await vi.advanceTimersByTimeAsync(delaysMs.at(-1) ?? 0);

    expect(slotsMade()).toBe(1);
    expect(settle).toHaveBeenLastCalledWith(true);
    expect(client.subscribe).toHaveBeenCalledTimes(attempts + 1);
  });
});
