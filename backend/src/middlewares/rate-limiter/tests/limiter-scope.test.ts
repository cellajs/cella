// review status:unreviewed

import { nanoid } from 'nanoid';
import { describe, expect, it, vi } from 'vitest';

// Undo the setup.ts mock: the test hands chargeLimiter a real route limiter.
vi.unmock('#/middlewares/rate-limiter/core');

const { rateLimiter } = await import('#/middlewares/rate-limiter/core');
const { chargeLimiter } = await import('#/middlewares/rate-limiter/buckets');

const workLimiter = () => rateLimiter('limit', `scope_${nanoid(8)}`, ['ip'], { limits: { points: 3, duration: 60 } });

/** Charging inside a request is proven in tests/security/oauth-metadata-fetch-limit.test.ts. */
describe('chargeLimiter', () => {
  it('refuses to charge outside a request, so the caller can refuse the work', async () => {
    expect(await chargeLimiter(workLimiter())).toBe(false);
  });
});
