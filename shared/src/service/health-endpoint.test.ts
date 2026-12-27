// review:unreviewed

import { describe, expect, it } from 'vitest';
import { createHealthEndpoint } from './health-endpoint.ts';

const app = createHealthEndpoint({ version: 'sha-123', components: () => ({ api: { status: 'healthy' } }) });

describe('createHealthEndpoint', () => {
  it('shallow GET /health returns 204 with version and caching headers', async () => {
    const res = await app.request('/health');
    expect(res.status).toBe(204);
    expect(res.headers.get('X-App-Version')).toBe('sha-123');
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=5');
  });

  it('depth=full returns the components, their worst status and the release, with the same headers', async () => {
    const res = await app.request('/health?depth=full');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: 'healthy',
      uptime: expect.any(Number),
      version: 'sha-123',
      components: { api: { status: 'healthy' } },
    });
    expect(res.headers.get('X-App-Version')).toBe('sha-123');
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=5');
  });

  it('returns 503 with every component while one is unhealthy, as the smoke step grades it', async () => {
    const sick = createHealthEndpoint({
      version: 'sha-503',
      components: async () => ({
        api: { status: 'healthy' },
        cdc: { status: 'unhealthy', reason: 'cdc_disconnected' },
        jobs: { status: 'degraded' },
      }),
    });
    const res = await sick.request('/health?depth=full');
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      status: 'unhealthy',
      components: { cdc: { status: 'unhealthy', reason: 'cdc_disconnected' }, jobs: { status: 'degraded' } },
    });
  });

  it('applies security headers on health responses', async () => {
    const res = await app.request('/health');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Strict-Transport-Security')).toBe('max-age=31536000; includeSubDomains; preload');
    expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
  });

  it('falls back to an empty 404 on unknown paths', async () => {
    const res = await app.request('/nope');
    expect(res.status).toBe(404);
  });

  it('serves under a mount prefix (yjs same-origin migration)', async () => {
    const { Hono } = await import('hono');
    const mounted = new Hono();
    mounted.route('/', app);
    mounted.route('/yjs', app);
    expect((await mounted.request('/yjs/health')).status).toBe(204);
    expect((await mounted.request('/health')).status).toBe(204);
  });
});
