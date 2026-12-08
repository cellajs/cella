import { describe, expect, it, vi } from 'vitest';
import { setTestConfig } from './test-utils';

setTestConfig({ enabledAuthStrategies: ['passkey'] });

// Keeps the real job store read; a test can make it fail once.
vi.mock('#/lib/jobs-health', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#/lib/jobs-health')>();
  return { ...actual, readJobsHealth: vi.fn(actual.readJobsHealth) };
});

async function fetchHealth(query = '') {
  const { baseApp: app } = await import('#/routes');
  return app.fetch(new Request(`http://localhost/health${query}`));
}

describe('Health endpoint', () => {
  it('GET /health returns shallow 204 by default', async () => {
    const res = await fetchHealth();

    expect(res.status).toBe(204);
    expect(res.headers.get('cache-control')).toContain('max-age=5');
    const text = await res.text();
    expect(text).toBe('');
  });

  it('GET /health?depth=full returns the status and reason of each component alone, as a 503 while a worker is unhealthy', async () => {
    const res = await fetchHealth('?depth=full');
    const body = (await res.json()) as Record<string, any>;
    const components = body.components as Record<string, any>;

    // No CDC worker connects in tests.
    expect(components.cdc).toMatchObject({ status: 'unhealthy', reason: 'worker_disconnected' });
    expect(body.status).toBe('unhealthy');
    expect(res.status).toBe(503);
    expect(res.headers.get('cache-control')).toContain('max-age=5');
    expect(body).toHaveProperty('uptime');
    expect(components).toHaveProperty('api');
    expect(components).toHaveProperty('database');
    expect(components).toHaveProperty('jobs');
    expect(['healthy', 'degraded']).toContain(components.jobs.status);
    expect(['healthy', 'unhealthy']).toContain(components.database.status);
    // The response is public: it carries no count, measurement or diagnostic detail of any component.
    for (const component of Object.values(components)) expect(Object.keys(component).filter((key) => key !== 'reason')).toEqual(['status']);
  });

  it("must not show a failed job store read's own message in the unauthenticated diagnostics", async () => {
    const { readJobsHealth } = await import('#/lib/jobs-health');
    const { clearJobsHealthCache } = await import('#/lib/health');
    clearJobsHealthCache();
    vi.mocked(readJobsHealth).mockRejectedValueOnce(new Error('failed query: select state from pgboss.job_marker'));

    const res = await fetchHealth('?depth=full');
    const text = await res.text();
    expect(text).not.toContain('job_marker');
    expect(JSON.parse(text).components.jobs).toMatchObject({ status: 'degraded', reason: 'jobs_unreadable' });
  });

  it("must not show a CDC flush failure's query text in the unauthenticated diagnostics", async () => {
    const { cdcWebSocketServer } = await import('#/lib/cdc-websocket');
    const socket = { on: (_event: string, _handler: (data: Buffer) => void) => {}, close: () => {} };
    const handlers: Record<string, (data: Buffer) => void> = {};
    socket.on = (event, handler) => {
      handlers[event] = handler;
    };
    // A cast to reach the private `handleConnection`: `accept` needs a real HTTP upgrade.
    (cdcWebSocketServer as unknown as { handleConnection: (ws: typeof socket) => void }).handleConnection(socket);
    const failure = { position: '0/1', count: 2, since: new Date().toISOString(), error: 'Failed query: select x from cdc_marker' };
    const payload = { status: 'degraded', reasons: ['reading_again'], details: { failure }, generation: 1 };
    handlers.message(Buffer.from(JSON.stringify({ _control: 'health', payload })));

    try {
      const text = await (await fetchHealth('?depth=full')).text();
      expect(text).not.toContain('cdc_marker');
      expect(JSON.parse(text).components.cdc).toEqual({ status: 'degraded', reason: 'reading_again' });
    } finally {
      cdcWebSocketServer.close();
    }
  });

  it("GET /health?depth=full passes the CDC worker's own grade and reasons on", async () => {
    const { cdcWebSocketServer } = await import('#/lib/cdc-websocket');
    const handlers: Record<string, (data: Buffer) => void> = {};
    const socket = {
      on: (event: string, handler: (data: Buffer) => void) => {
        handlers[event] = handler;
      },
      close: () => {},
    };
    // A cast to reach the private `handleConnection`: `accept` needs a real HTTP upgrade.
    (cdcWebSocketServer as unknown as { handleConnection: (ws: typeof socket) => void }).handleConnection(socket);
    const payload = {
      status: 'degraded',
      reasons: ['reading_again', 'wal_lag_high'],
      details: { replication: 'stopped', lagBytes: 5 },
      generation: 1,
    };
    handlers.message(Buffer.from(JSON.stringify({ _control: 'health', payload })));

    try {
      const res = await fetchHealth('?depth=full');
      const cdc = ((await res.json()) as Record<string, any>).components.cdc;

      expect(cdc).toEqual({ status: 'degraded', reason: 'reading_again,wal_lag_high' });
    } finally {
      cdcWebSocketServer.close();
    }
  });
});
