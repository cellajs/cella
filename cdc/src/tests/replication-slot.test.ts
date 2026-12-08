import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { LogicalReplicationService, PgoutputPlugin } from 'pg-logical-replication';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** A stand-in for Postgres; `stale` marks a slot made ahead of its publication. */
const postgres = vi.hoisted(() => ({ reachable: true, slot: true, stale: false, heldByAnother: false, statements: [] as string[] }));

vi.mock('../lib/db', () => {
  const dialect = new PgDialect();
  return {
    cdcDb: {
      execute: async (query: SQL) => {
        const text = dialect.sqlToQuery(query).sql;
        postgres.statements.push(text);
        if (!postgres.reachable) throw new Error('ECONNREFUSED');
        if (text.includes('pg_create_logical_replication_slot')) Object.assign(postgres, { slot: true, stale: false });
        if (text.includes('pg_drop_replication_slot')) postgres.slot = false;
        if (text.includes('FROM pg_replication_slots'))
          return { rows: postgres.slot ? [{ wal_status: 'reserved', active: postgres.heldByAnother }] : [] };
        return { rows: [] };
      },
    },
    sslCa: undefined,
  };
});

vi.mock('../network/websocket-client', () => ({ wsClient: { isConnected: () => true, whenConnected: async () => {}, apiAwaySince: null } }));

// The lost cases have their own tests: here each test passes the loop its own `settle`.
vi.mock('../pipeline/verify', () => ({
  readLostCaseFacts: vi.fn(async () => ({ lastActivityAt: null, countersAreLost: false })),
  rebuildBooks: vi.fn(),
  rebuildWasInterrupted: vi.fn(),
  ensureBooksStateRestored: vi.fn(),
}));

import { cdcSlotName, resourceLimits } from '../constants';
import { log } from '../lib/pino';
import { gradeWorker } from '../network/health';
import { runBetweenFlushes } from '../pipeline/handle-message';
import { subscribeWithReconnect } from '../pipeline/replication';
import { metrics } from '../services/cdc-metrics';
import { replicationState } from '../services/replication-state';

const { delaysMs } = resourceLimits.reread;
const { rereadUnhealthyMs, walLagUnhealthyBytes } = resourceLimits.health;

const slotIsMissing = Object.assign(new Error('replication slot "cdc_slot" does not exist'), { code: '42704' });

/** Rejects `failures` subscribe() calls with `error`, then stays pending like a live subscription. */
function makeService(failures: number, error: Error = slotIsMissing): LogicalReplicationService {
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
/** The setup check and the lost cases have their own tests: here every statement sent concerns the slot. */
const noOtherSteps = { checkSetup: async () => [], settle: async () => {} };

beforeEach(() => {
  vi.useFakeTimers();
  replicationState.reset();
  Object.assign(postgres, { reachable: true, slot: true, stale: false, heldByAnother: false, statements: [] });
  metrics.lagBytes = null;
});

afterEach(() => {
  // Ends a loop left waiting on a timer.
  replicationState.stopping = true;
  vi.useRealTimers();
});

describe('subscribeWithReconnect: replication slot lifecycle', () => {
  it('stops the service of an attempt that failed before the next one starts', async () => {
    const service = makeService(1);
    void subscribeWithReconnect(plugin, { createService: () => service, ...noOtherSteps });
    await vi.advanceTimersByTimeAsync(delaysMs[0] + 10);

    expect(service.stop).toHaveBeenCalledTimes(1);
    expect(service.subscribe).toHaveBeenCalledTimes(2);
  });

  it('is subscribed from the moment it subscribes until that subscription ends', async () => {
    let endSubscription: (error: Error) => void = () => {};
    const service = {
      subscribe: vi.fn(
        () =>
          new Promise((_resolve, reject) => {
            endSubscription = reject;
          }),
      ),
      stop: vi.fn(async () => {}),
    } as unknown as LogicalReplicationService;

    expect(replicationState.subscribed).toBe(false);
    void subscribeWithReconnect(plugin, { createService: () => service, ...noOtherSteps });
    await vi.advanceTimersByTimeAsync(0);
    expect(replicationState.subscribed).toBe(true);

    endSubscription(new Error('Connection terminated unexpectedly'));
    await vi.advanceTimersByTimeAsync(0);
    expect(replicationState.subscribed).toBe(false);
  });

  it('must not read from a setup that does not match the worker: it reports the problem and tries again', async () => {
    const service = makeService(0);
    let checks = 0;
    const checkSetup = async () => (++checks < 3 ? ["publication 'cdc_pub' lacks tracked tables: attachments"] : []);

    void subscribeWithReconnect(plugin, { createService: () => service, checkSetup, settle: async () => {} });
    await vi.advanceTimersByTimeAsync(0);

    expect(service.subscribe).not.toHaveBeenCalled();
    expect(replicationState.setupProblems).toEqual(["publication 'cdc_pub' lacks tracked tables: attachments"]);

    await vi.advanceTimersByTimeAsync(delaysMs[0] + delaysMs[1] + 10);
    expect(service.subscribe).toHaveBeenCalledTimes(1);
    expect(replicationState.setupProblems).toEqual([]);
  });

  it('must not make a slot ahead of a publication that is missing: such a slot can never be read', async () => {
    postgres.slot = false;
    const service = makeService(0);
    const checkSetup = async () => ["publication 'cdc_pub' lacks tracked tables: attachments, tenants"];

    void subscribeWithReconnect(plugin, { createService: () => service, checkSetup, settle: async () => {} });
    await vi.advanceTimersByTimeAsync(delaysMs[0] + delaysMs[1] + delaysMs[2]);

    expect(slotsMade()).toBe(0);
    expect(service.subscribe).not.toHaveBeenCalled();
  });

  it('looks for the slot again before every subscribe attempt', async () => {
    const service = makeService(3);

    void subscribeWithReconnect(plugin, { createService: () => service, ...noOtherSteps });
    await vi.advanceTimersByTimeAsync(0);
    expect(slotLookups()).toBe(1);

    // A dropped database takes its slots with it.
    await vi.advanceTimersByTimeAsync(delaysMs[0]);
    expect(slotLookups()).toBe(2);

    await vi.advanceTimersByTimeAsync(delaysMs[1]);
    expect(slotLookups()).toBe(3);
  });

  it('makes the slot once the database becomes reachable (worker started while it was down)', async () => {
    // CDC started while the database is down never replicates if it looks for the slot at startup only.
    postgres.reachable = false;
    postgres.slot = false;
    const service = makeService(1);

    void subscribeWithReconnect(plugin, { createService: () => service, ...noOtherSteps });
    await vi.advanceTimersByTimeAsync(0);
    expect(slotLookups()).toBe(1);
    expect(slotsMade()).toBe(0);

    postgres.reachable = true;
    await vi.advanceTimersByTimeAsync(delaysMs[0]);

    expect(slotsMade()).toBe(1);
    expect(service.subscribe).toHaveBeenCalledTimes(2);
  });

  it('must not fight the outgoing worker for a slot that already exists', async () => {
    // A rolling deploy keeps the slot in the outgoing worker until handoff: subscribe() rejects with 55006 meanwhile.
    const held = Object.assign(new Error('replication slot "cdc_slot" is active for PID 4242'), { code: '55006' });
    const service = makeService(2, held);

    void subscribeWithReconnect(plugin, { createService: () => service, ...noOtherSteps });
    await vi.advanceTimersByTimeAsync(delaysMs[0] + delaysMs[1]);

    expect(service.subscribe).toHaveBeenCalledTimes(3);
    expect(slotsMade()).toBe(0);
    expect(slotsDropped()).toBe(0);
    expect(sent('pg_terminate_backend')).toBe(0);
  });
});

describe('subscribeWithReconnect: between two subscriptions', () => {
  it('must not settle the lost cases while another worker still reads the slot: its flushes go on beside a rebuild', async () => {
    // A deploy: the outgoing worker holds the slot, so the subscribe is refused until it lets go.
    const held = Object.assign(new Error('replication slot "cdc_slot" is active for PID 4242'), { code: '55006' });
    const service = makeService(2, held);
    const settle = vi.fn(async () => {});
    postgres.heldByAnother = true;

    void subscribeWithReconnect(plugin, { createService: () => service, checkSetup: async () => [], settle });
    await vi.advanceTimersByTimeAsync(delaysMs[0] + 10);
    expect(service.subscribe).toHaveBeenCalledTimes(2);
    expect(settle).not.toHaveBeenCalled();

    postgres.heldByAnother = false;
    await vi.advanceTimersByTimeAsync(delaysMs[1]);
    expect(settle).toHaveBeenCalledTimes(1);
    expect(service.subscribe).toHaveBeenCalledTimes(3);
  });

  it('must not settle the lost cases while a flush of the subscription that ended is in flight', async () => {
    // Stands for what holds the buffer: a flush still recording, or a verify taking its snapshot.
    let finish: () => void = () => {};
    void runBetweenFlushes(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const settle = vi.fn(async () => {});
    const service = makeService(0);

    void subscribeWithReconnect(plugin, { createService: () => service, checkSetup: async () => [], settle });
    await vi.advanceTimersByTimeAsync(5000);
    const settledMeanwhile = settle.mock.calls.length;
    finish();
    await vi.advanceTimersByTimeAsync(0);

    // A rebuild beside an in-flight flush would count its changes twice.
    expect(settledMeanwhile).toBe(0);
    expect(settle).toHaveBeenCalledOnce();
    expect(service.subscribe).toHaveBeenCalledOnce();
  });
});

describe('subscribeWithReconnect: past the WAL bound', () => {
  const held = Object.assign(new Error('replication slot "cdc_slot" is active for PID 4242'), { code: '55006' });

  it('must not drop a slot past the bound for a failure of a moment: a worker behind it that reads keeps its backlog', async () => {
    // A deploy of a worker that is far behind: the outgoing one hands the slot over.
    metrics.lagBytes = walLagUnhealthyBytes;
    const service = makeService(2, held);

    void subscribeWithReconnect(plugin, { createService: () => service, ...noOtherSteps });
    await vi.advanceTimersByTimeAsync(delaysMs[0] + delaysMs[1]);

    expect(service.subscribe).toHaveBeenCalledTimes(3);
    expect(slotsDropped()).toBe(0);
  });

  it('drops a slot past the bound once the worker has not got past its failure for ten minutes, and makes a new one as a lost case', async () => {
    metrics.lagBytes = walLagUnhealthyBytes;
    const service = makeService(Number.POSITIVE_INFINITY, new Error('Connection terminated unexpectedly'));
    const settle = vi.fn(async () => {});

    void subscribeWithReconnect(plugin, { createService: () => service, checkSetup: async () => [], settle });
    await vi.advanceTimersByTimeAsync(rereadUnhealthyMs - 1000);
    expect(slotsDropped()).toBe(0);

    await vi.advanceTimersByTimeAsync(delaysMs.at(-1) ?? 0);
    expect(slotsDropped()).toBe(1);
    expect(slotsMade()).toBe(1);
    expect(settle).toHaveBeenLastCalledWith(true);
  });
});

describe('subscribeWithReconnect: a slot that predates its publication', () => {
  const slotPredatesPublication = Object.assign(new Error('publication "cdc_pub" does not exist'), { code: '42704' });

  /** A slot made by hand ahead of its publication: every stream of it fails, until the slot is made anew. */
  const staleService = () => {
    const service = makeService(0);
    vi.mocked(service.subscribe).mockImplementation(() => (postgres.stale ? Promise.reject(slotPredatesPublication) : new Promise<never>(() => {})));
    return service;
  };

  it('keeps the slot and turns unhealthy, naming the slot; one an operator drops is made anew as a lost case', async () => {
    postgres.stale = true;
    vi.mocked(log.error).mockClear();
    const service = staleService();
    const settle = vi.fn(async () => {});

    void subscribeWithReconnect(plugin, { createService: () => service, checkSetup: async () => [], settle });
    await vi.advanceTimersByTimeAsync(rereadUnhealthyMs + 60_000);

    expect(slotsDropped()).toBe(0);
    expect(sent('pg_terminate_backend')).toBe(0);
    expect(settle).not.toHaveBeenCalledWith(true);
    expect(gradeWorker().status).toBe('unhealthy');
    expect(gradeWorker().reasons).toContain('reading_again');
    expect(vi.mocked(log.error)).toHaveBeenCalledWith(expect.stringContaining(`replication slot '${cdcSlotName}'`), expect.anything());

    // An operator drops the slot: the next attempt makes a new one and settles the loss before it reads the stream.
    postgres.slot = false;
    const attempts = vi.mocked(service.subscribe).mock.calls.length;
    await vi.advanceTimersByTimeAsync(delaysMs.at(-1) ?? 0);

    expect(slotsMade()).toBe(1);
    expect(settle).toHaveBeenLastCalledWith(true);
    expect(service.subscribe).toHaveBeenCalledTimes(attempts + 1);
  });
});
