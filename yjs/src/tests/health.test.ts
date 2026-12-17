// review:unreviewed

import { describe, expect, it, vi } from 'vitest';

const listener = { status: 'listening' as 'listening' | 'connecting' | 'off' };
vi.mock('../data/listener', () => ({ logListenerStatus: () => listener.status }));

const { healthApp } = await import('../server/health');

async function fullHealth() {
  const [bare, prefixed] = await Promise.all(['/health?depth=full', '/yjs/health?depth=full'].map((path) => healthApp.request(path)));
  expect(prefixed.status).toBe(200);
  expect(await prefixed.json()).toMatchObject({ listener: listener.status });
  return (await bare.json()) as { status: string; listener: string };
}

describe('health', () => {
  it('reports the log listener: healthy while it listens or is off (no database)', async () => {
    for (const status of ['listening', 'off'] as const) {
      listener.status = status;
      expect(await fullHealth()).toMatchObject({ status: 'healthy', listener: status });
    }
  });

  it('is degraded while the listener reconnects: outside writes reach connected editors only at the active stamp', async () => {
    listener.status = 'connecting';
    expect(await fullHealth()).toMatchObject({ status: 'degraded', listener: 'connecting' });
  });
});
