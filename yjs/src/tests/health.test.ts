// review:unreviewed

import { healthResponseSchema } from 'shared/health-status';
import { describe, expect, it, vi } from 'vitest';

const listener = { status: 'listening' as 'listening' | 'connecting' | 'off' };
vi.mock('../data/listener', () => ({ logListenerStatus: () => listener.status }));

const { healthEndpoint } = await import('../server/health');

async function fullHealth() {
  const [bare, prefixed] = await Promise.all(['/health?depth=full', '/yjs/health?depth=full'].map((path) => healthEndpoint.request(path)));
  expect(prefixed.status).toBe(200);
  expect(await prefixed.json()).toHaveProperty('components.listener');
  return healthResponseSchema.parse(await bare.json());
}

describe('health', () => {
  it('reports the log listener: healthy while it listens or is off (no database)', async () => {
    for (const status of ['listening', 'off'] as const) {
      listener.status = status;
      expect(await fullHealth()).toMatchObject({ status: 'healthy', components: { listener: { status: 'healthy' } } });
    }
  });

  it('is degraded while the listener reconnects: outside writes reach connected editors only at the active stamp', async () => {
    listener.status = 'connecting';
    expect(await fullHealth()).toMatchObject({ status: 'degraded', components: { listener: { status: 'degraded', reason: 'listener_connecting' } } });
  });
});
