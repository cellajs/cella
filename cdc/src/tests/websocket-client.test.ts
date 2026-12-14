// review:unreviewed

import type { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface FakeSocket extends EventEmitter {
  sent: string[];
  ping: () => void;
  /** The API accepts the connection. */
  open: () => void;
  /** An open connection is lost. */
  drop: () => void;
  /** A connection attempt fails: no API listens. */
  refuse: () => void;
}

/** Every socket the client made, newest last. */
const sockets = vi.hoisted(() => [] as FakeSocket[]);

vi.mock('ws', async () => {
  const { EventEmitter } = await import('node:events');
  class Socket extends EventEmitter {
    readyState = 0;
    sent: string[] = [];
    ping = vi.fn();
    constructor() {
      super();
      sockets.push(this);
    }
    send(message: string) {
      this.sent.push(message);
    }
    close() {
      this.readyState = 3;
      this.emit('close', 1000, Buffer.from(''));
    }
    open() {
      this.readyState = 1;
      this.emit('open');
    }
    drop() {
      this.readyState = 3;
      this.emit('close', 1006, Buffer.from(''));
    }
    refuse() {
      this.emit('error', Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }));
      this.drop();
    }
  }
  return { default: Socket };
});

vi.mock('../lib/db', () => ({ cdcDb: { execute: vi.fn(async () => ({ rows: [] })) } }));
// The real monitor measures this test process, which is busy at times.
vi.mock('shared/service/event-loop-monitor', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/service/event-loop-monitor')>()),
  getEventLoopDelayMs: () => 0,
}));

const latest = () => sockets.at(-1) as FakeSocket;

/** A client of its own for every test: the module holds one client for the life of the process. */
const freshClient = async () => (await import('../network/websocket-client')).wsClient;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  sockets.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('wsClient: since when the API is away', () => {
  it('is not away while the first attempt runs', async () => {
    const wsClient = await freshClient();
    wsClient.connect();

    expect(wsClient.apiAwaySince).toBeNull();
    expect(wsClient.isConnected()).toBe(false);
  });

  it('counts from the first attempt that failed when no connection was ever open, and keeps that moment', async () => {
    const wsClient = await freshClient();
    wsClient.connect();
    latest().refuse();
    const since = wsClient.apiAwaySince;
    expect(since).toEqual(new Date());

    for (let attempt = 0; attempt < 3; attempt++) {
      await vi.advanceTimersByTimeAsync(6000);
      latest().refuse();
    }
    expect(sockets.length).toBe(4);
    expect(wsClient.apiAwaySince).toBe(since);
  });

  it('counts from the moment an open connection closes, and no longer once one opens', async () => {
    const wsClient = await freshClient();
    wsClient.connect();
    latest().open();
    expect(wsClient.apiAwaySince).toBeNull();

    await vi.advanceTimersByTimeAsync(30_000);
    latest().drop();
    expect(wsClient.apiAwaySince).toEqual(new Date());

    // The client connects again by itself, within its backoff of 1 to 5 seconds.
    await vi.advanceTimersByTimeAsync(1300);
    expect(sockets.length).toBe(2);
    latest().open();
    expect(wsClient.apiAwaySince).toBeNull();
    expect(wsClient.isConnected()).toBe(true);
  });

  it('logs one line when the API goes away and one when it is back, however many attempts lie between', async () => {
    const { log } = await import('../lib/pino');
    const lines = (level: 'info' | 'warn', text: string) => vi.mocked(log[level]).mock.calls.filter(([message]) => String(message).includes(text));
    const before = { away: lines('warn', 'API away').length, reachable: lines('info', 'API reachable').length };
    const wsClient = await freshClient();

    wsClient.connect();
    latest().open();
    latest().drop();
    for (let attempt = 0; attempt < 4; attempt++) {
      await vi.advanceTimersByTimeAsync(6000);
      latest().refuse();
    }
    await vi.advanceTimersByTimeAsync(6000);
    latest().open();

    expect(lines('warn', 'API away').length - before.away).toBe(1);
    expect(lines('info', 'API reachable').length - before.reachable).toBe(2);
  });

  it('sends no ping of its own: the health report is its traffic', async () => {
    const wsClient = await freshClient();
    wsClient.connect();
    latest().open();

    await vi.advanceTimersByTimeAsync(120_000);

    expect(latest().ping).not.toHaveBeenCalled();
  });
});

describe('wsClient.send', () => {
  const healthMessage = { _control: 'health' as const, payload: { status: 'healthy' as const, reasons: [] } };

  it('sends the message as JSON over an open connection', async () => {
    const wsClient = await freshClient();
    wsClient.connect();
    latest().open();

    wsClient.send(healthMessage);

    expect(latest().sent).toEqual(['{"_control":"health","payload":{"status":"healthy","reasons":[]}}']);
    expect(wsClient.messagesSent).toBe(1);
  });

  it('throws that the API is unreachable when no connection is open', async () => {
    const wsClient = await freshClient();
    wsClient.connect();

    expect(() => wsClient.send(healthMessage)).toThrow('The API is not reachable');
    expect(wsClient.messagesSent).toBe(0);
  });

  it('fails the flush of a row that cannot be serialized: nothing is acknowledged and nothing is sent', async () => {
    const wsClient = await freshClient();
    const { sendMessageToApi } = await import('../lib/api-messages');
    const { FlushBuffer } = await import('../lib/flush-buffer');
    const { replicationState } = await import('../lib/replication-state');
    const { mockCdcActivity, mockPendingChange } = await import('./factories');
    wsClient.connect();
    latest().open();

    // A BigInt has no JSON form: the row itself fails the flush.
    const acknowledge = vi.fn(async () => {});
    const buffer = new FlushBuffer(
      async () => sendMessageToApi({ ...mockCdcActivity(), id: 'act-1' }, { id: 'row-1', size: 10n }, {} as never),
      acknowledge,
      10,
      1,
    );
    buffer.onFailed = (error, position) => replicationState.recordFailure(position, error);

    await buffer.enqueue([mockPendingChange({ lsn: '0/50' })]);

    expect(replicationState.failure).toMatchObject({ position: '0/50', error: expect.stringContaining('BigInt') });
    expect(acknowledge).not.toHaveBeenCalled();
    expect(latest().sent).toEqual([]);
  });
});

describe('wsClient: waiting for the API', () => {
  it('lets a flush wait until a connection opens', async () => {
    const wsClient = await freshClient();
    wsClient.connect();
    let connected = false;
    void wsClient.whenConnected().then(() => {
      connected = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(connected).toBe(false);

    latest().open();
    await vi.advanceTimersByTimeAsync(0);
    expect(connected).toBe(true);
  });

  it('rejects the wait when CDC closes the client for good, and connects no more', async () => {
    const wsClient = await freshClient();
    wsClient.connect();
    const waiting = wsClient.whenConnected();

    wsClient.close();

    await expect(waiting).rejects.toThrow('The API is not reachable');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sockets.length).toBe(1);
  });
});

describe('the health report at connect', () => {
  it('sends a health report as soon as a connection opens, so the API shows no stale report of a CDC process that just connected', async () => {
    const wsClient = await freshClient();
    const { startHealthReporter, stopHealthReporter } = await import('../network/health-reporter');
    startHealthReporter();
    try {
      wsClient.connect();
      latest().open();

      // At once: the timer would bring the first report 15 seconds later.
      expect(latest().sent).toHaveLength(1);
      expect(JSON.parse(latest().sent[0])).toEqual({
        _control: 'health',
        payload: { status: 'degraded', reasons: ['replication_stopped'], details: expect.any(Object), generation: 1 },
      });

      await vi.advanceTimersByTimeAsync(15_000);
      expect(latest().sent).toHaveLength(2);
    } finally {
      stopHealthReporter();
    }
  });
});
