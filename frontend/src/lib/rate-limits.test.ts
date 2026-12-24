// review:reviewed by:flipvanhaaren (2026-12-16, e8025978)

import { afterEach, describe, expect, it, vi } from 'vitest';
import { rateLimitWaitMs, recordRateLimit } from '~/lib/rate-limits';

const report = (left: string, policy: string, status = 200) =>
  recordRateLimit(new Response(null, { status, headers: { RateLimit: left, 'RateLimit-Policy': policy } }));

describe('reported rate limits', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('must not hold background work back via a rate limit above its share', () => {
    report('"read";r=301;t=120', '"read";q=1000;w=300');

    expect(rateLimitWaitMs(0.3)).toBe(0);
  });

  it('must not let background work through via a rate limit at its share before its window ends', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    report('"read";r=300;t=120', '"read";q=1000;w=300');

    expect(rateLimitWaitMs(0.3)).toBe(120_000);
    vi.setSystemTime(Date.now() + 120_000);
    expect(rateLimitWaitMs(0.3)).toBe(0);
  });

  it("must not read one policy's rate limit as another's via a field with several members", () => {
    // A window ends `t` seconds after its report arrives: the clock stands still until the read-back.
    vi.useFakeTimers({ toFake: ['Date'] });
    report('"points";r=0;t=60, "read";r=900;t=60', '"points";q=10;w=3600, "read";q=1000;w=300');

    expect(rateLimitWaitMs(0.3)).toBe(0);
  });

  // Booking every rejected GET on the read rate limit would make the rejected list refetch in a loop.
  it('must not hold reads back via a GET that a limiter of its own rejected, while the read rate limit holds them on its own rejection', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    report('"read";r=900;t=60', '"read";q=1000;w=300');
    report('"presignedUrl";r=0;t=30', '"presignedUrl";q=100;w=60', 429);
    expect(rateLimitWaitMs(0)).toBe(0);

    report('"read";r=0;t=45', '"read";q=1000;w=300', 429);
    expect(rateLimitWaitMs(0)).toBe(45_000);
  });
});
