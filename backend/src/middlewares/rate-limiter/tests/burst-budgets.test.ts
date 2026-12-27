// review:unreviewed

import { eq } from 'drizzle-orm';
import { type Context, Hono } from 'hono';
import { nanoid } from 'nanoid';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '#/core/context';
import { getMaintenanceDb } from '#/db/db';
import { rateLimitsTable } from '#/middlewares/rate-limiter/rate-limits-db';
import type { BudgetOpts, RateLimitMode } from '#/middlewares/rate-limiter/types';

// Undo the setup.ts mock: these tests drive the real middleware against the real database store.
vi.unmock('#/middlewares/rate-limiter/core');

const { rateLimiter } = await import('#/middlewares/rate-limiter/core');
const { keyPartOf } = await import('#/middlewares/rate-limiter/buckets');
const { appErrorHandler } = await import('#/lib/error-handler');

const budget = { points: 5, duration: 60 * 60, blockDuration: 60 * 30 };

type HandlerStatus = 200 | 204 | 302 | 400 | 401;

/** A route behind a fresh limiter; after `hold`, a request waits in the handler until `release`. */
function guardedRoute(
  mode: RateLimitMode,
  status: HandlerStatus,
  limits: typeof budget = budget,
  opts: Pick<BudgetOpts, 'getPointsBudget' | 'countsInProcess' | 'reportsRateLimit'> = {},
) {
  const getConsumePoints = (ctx: Context<Env>) => Number(ctx.req.header('x-cost') ?? 1);
  const key = `burst_${nanoid(8)}`;
  const limiter =
    mode === 'limit' ? rateLimiter(mode, key, ['ip'], { limits, getConsumePoints, ...opts }) : rateLimiter(mode, key, ['ip'], { limits });
  const app = new Hono<Env>();
  app.onError(appErrorHandler);
  let reached = 0;
  let held: Promise<void> | null = null;
  let release = () => {};
  app.post('/attempt', limiter, async (ctx) => {
    reached++;
    if (ctx.req.header('x-fail-fast')) return ctx.json({}, 401);
    // Stands in for the handler's own work, which the rest of the burst overlaps.
    await (held ?? new Promise((resolve) => setTimeout(resolve, 25)));
    if (status === 302) return ctx.redirect('http://localhost/app', 302);
    if (status === 204) return ctx.body(null, 204);
    return ctx.json({}, status);
  });
  const attempt = async (ip: string, { failFast = false, cost = 1 } = {}) =>
    app.request('http://localhost/attempt', {
      method: 'POST',
      headers: { 'x-forwarded-for': ip, 'x-cost': String(cost), ...(failFast && { 'x-fail-fast': '1' }) },
    });
  const hold = () => {
    held = new Promise((resolve) => {
      release = () => {
        held = null;
        resolve();
      };
    });
  };
  return { limiter, attempt, reached: () => reached, hold, release: () => release() };
}

const randomIp = () => `203.0.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 254)}`;
/** Sends `size` requests at once, held in the handler until the whole burst is in flight, however slow the database. */
async function burst(route: ReturnType<typeof guardedRoute>, ip: string, size: number) {
  const reachedBefore = route.reached();
  let responded = 0;
  route.hold();
  const statuses = Array.from({ length: size }, () =>
    route.attempt(ip).then((response) => {
      responded++;
      return response.status;
    }),
  );
  try {
    await vi.waitFor(() => expect(responded + route.reached() - reachedBefore).toBe(size), { timeout: 10_000 });
  } finally {
    route.release();
  }
  return Promise.all(statuses);
}

/** The bucket's row for `ip`, read past RLS. */
const bucketOf = async (limiter: { keyPrefix: string }, ip: string) => {
  const [row] = await getMaintenanceDb('rate limit test')
    .select()
    .from(rateLimitsTable)
    .where(eq(rateLimitsTable.key, `${limiter.keyPrefix}:${keyPartOf('ip', ip)}`));
  return row;
};

/** A burst's requests all pass checks run before any failure is recorded: a fail-mode budget must still hold. */
describe('fail-mode budgets under a parallel burst', () => {
  it('must not let a parallel burst past a failure budget via checks that run before the handler', async () => {
    for (const mode of ['failseries', 'fail'] as const) {
      const route = guardedRoute(mode, 401);

      const statuses = await burst(route, randomIp(), 20);

      expect(route.reached(), mode).toBeLessThanOrEqual(budget.points);
      expect(statuses.filter((status) => status === 401).length, mode).toBe(route.reached());
      expect(statuses.filter((status) => status === 429).length, mode).toBe(20 - route.reached());
    }
  });

  it('blocks the key in the database for the block duration once the budget is spent', async () => {
    const route = guardedRoute('failseries', 401);
    const ip = randomIp();

    for (let attempt = 0; attempt < budget.points; attempt++) expect((await route.attempt(ip)).status).toBe(401);

    const rejected = await route.attempt(ip);
    expect(rejected.status).toBe(429);
    // Every process reads the same block, and the lockout email announces the same length.
    const row = await bucketOf(route.limiter, ip);
    const blockSeconds = ((row?.expire?.getTime() ?? 0) - Date.now()) / 1000;
    expect(blockSeconds).toBeGreaterThan(budget.blockDuration - 60);
    expect(blockSeconds).toBeLessThanOrEqual(budget.blockDuration);
    expect(Number(rejected.headers.get('retry-after'))).toBeLessThanOrEqual(budget.blockDuration);
  });

  it('must not keep a key blocked in this process after its block ended in the database', async () => {
    const route = guardedRoute('failseries', 401);
    const ip = randomIp();
    for (let attempt = 0; attempt <= budget.points; attempt++) await route.attempt(ip);

    await getMaintenanceDb('rate limit test')
      .update(rateLimitsTable)
      .set({ expire: new Date(Date.now() - 1000) })
      .where(eq(rateLimitsTable.key, `${route.limiter.keyPrefix}:${keyPartOf('ip', ip)}`));

    const statuses: number[] = [];
    for (let attempt = 0; attempt <= budget.points; attempt++) statuses.push((await route.attempt(ip)).status);
    expect(statuses).toEqual([...Array(budget.points).fill(401), 429]);
  });

  it('counts no successful attempt against the budget (positive control)', async () => {
    for (const mode of ['failseries', 'fail'] as const) {
      const succeeding = guardedRoute(mode, 200);
      const ip = randomIp();

      for (let attempt = 0; attempt < 12; attempt++) expect((await succeeding.attempt(ip)).status, mode).toBe(200);
      expect(await burst(succeeding, ip, budget.points), mode).toEqual(Array(budget.points).fill(200));
      expect(succeeding.reached(), mode).toBe(12 + budget.points);

      // A success resets a `failseries` series and gives a `fail` attempt back: the budget stays whole.
      expect((await bucketOf(succeeding.limiter, ip))?.points ?? 0, mode).toBe(0);
    }
  });
});

/** A send budget (`limit` or `success`) must not let a parallel burst through either. */
describe('send budgets under a parallel burst', () => {
  it('must not send more than a limit budget via a parallel burst on a new key', async () => {
    // The magic-link limiter's shape: two per address per window.
    const route = guardedRoute('limit', 200, { points: 2, duration: 60 * 30, blockDuration: 0 });

    const statuses = await burst(route, randomIp(), 20);

    expect(route.reached()).toBe(2);
    expect(statuses.filter((status) => status === 429)).toHaveLength(18);
  });

  it('must not send more than a success budget via a parallel burst', async () => {
    // The email spam limiter's shape: ten successful sends per hour.
    const route = guardedRoute('success', 200, { points: 10, duration: 60 * 60, blockDuration: 60 * 30 });

    const statuses = await burst(route, randomIp(), 20);

    expect(route.reached()).toBe(10);
    expect(statuses.filter((status) => status === 429)).toHaveLength(10);
  });

  it('counts only successful sends against a success budget (positive control)', async () => {
    const failing = guardedRoute('success', 401, { points: 10, duration: 60 * 60, blockDuration: 60 * 30 });
    const ip = randomIp();

    const statuses = await burst(failing, ip, 10);
    for (let attempt = 0; attempt < 5; attempt++) statuses.push((await failing.attempt(ip)).status);

    expect(statuses).toEqual(Array(15).fill(401));
    expect((await bucketOf(failing.limiter, ip))?.points ?? 0).toBe(0);
  });
});

/** The static ceiling must hold in process (a key under 80% of its budget) and in the database, in every window. */
describe('a points budget at the static ceiling', () => {
  it('must not accept requests past the static ceiling via the in-process counter', async () => {
    // The points limiter's shape, scaled down: a tenant budget far above the ceiling, and no block past the window.
    const route = guardedRoute(
      'limit',
      200,
      { points: 10, duration: 60 * 60, blockDuration: 0 },
      { getPointsBudget: () => 5000, countsInProcess: true },
    );
    const ip = randomIp();

    const statuses: number[] = [];
    for (let attempt = 0; attempt < 25; attempt++) statuses.push((await route.attempt(ip)).status);

    expect(statuses).toEqual([...Array(10).fill(200), ...Array(15).fill(429)]);
    expect(route.reached()).toBe(10);
  });

  it('must not reopen a tenant budget via a bulk request rejected after requests counted in process', async () => {
    const route = guardedRoute(
      'limit',
      200,
      { points: 5000, duration: 60 * 60, blockDuration: 0 },
      { getPointsBudget: () => 10, countsInProcess: true },
    );
    const ip = randomIp();
    for (let attempt = 0; attempt < 7; attempt++) expect((await route.attempt(ip)).status).toBe(200);

    expect((await route.attempt(ip, { cost: 4 })).status).toBe(429);
    // The seven reach the row with the rejection; the rejected four do not.
    expect((await bucketOf(route.limiter, ip))?.points).toBe(7);
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 5; attempt++) statuses.push((await route.attempt(ip)).status);
    expect(statuses).toEqual([200, 200, 200, 429, 429]);
  });

  describe('across windows', () => {
    const minutes = (count: number) => count * 60 * 1000;
    let start = 0;

    // The row's expiry, the store's block and the in-process hour all read the clock from Date.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      start = Date.now();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    const acceptedAt = async (route: ReturnType<typeof guardedRoute>, ip: string, minute: number, count: number) => {
      vi.setSystemTime(start + minutes(minute));
      let accepted = 0;
      for (let attempt = 0; attempt < count; attempt++) if ((await route.attempt(ip)).status === 200) accepted++;
      return accepted;
    };

    const pointsRoute = () =>
      guardedRoute('limit', 200, { points: 10, duration: 60 * 60, blockDuration: 0 }, { getPointsBudget: () => 5000, countsInProcess: true });

    it('must not accept more than the ceiling in an hour via a row that restarts while the in-process count goes on', async () => {
      const route = pointsRoute();
      const ip = randomIp();

      // A slow first hour: the count reaches the database only at minute 50, and the row opens there.
      expect(await acceptedAt(route, ip, 0, 7)).toBe(7);
      expect(await acceptedAt(route, ip, 50, 5)).toBe(3);

      expect(await acceptedAt(route, ip, 61, 12)).toBe(10);
      // A row with an hour of its own, opened at minute 50, would restart here.
      expect(await acceptedAt(route, ip, 111, 12)).toBe(0);

      expect(await acceptedAt(route, ip, 121, 12)).toBe(10);
    });

    it('serves a client that stays under the ceiling in every hour (positive control)', async () => {
      const route = pointsRoute();
      const ip = randomIp();

      // Nine requests an hour for three hours: the row opens late in each hour and must end with it.
      let accepted = 0;
      for (let request = 0; request < 27; request++) accepted += await acceptedAt(route, ip, (request * 60) / 9, 1);

      expect(accepted).toBe(27);
    });

    /** The sync-read limiter's shape, scaled down. */
    const pacedRoute = () => guardedRoute('limit', 200, { points: 10, duration: 60 * 5, blockDuration: 0 }, { countsInProcess: true });

    it('must not accept more than a pace allows in its window via a budget handed out again inside it', async () => {
      const route = pacedRoute();
      const ip = randomIp();

      expect(await acceptedAt(route, ip, 0, 12)).toBe(10);
      // No block ends inside the window: nothing passes until the window is over.
      expect(await acceptedAt(route, ip, 1, 12)).toBe(0);
      expect(await acceptedAt(route, ip, 4.9, 12)).toBe(0);

      // The next window brings the budget back: no hour-long window or block holds it.
      expect(await acceptedAt(route, ip, 5.1, 12)).toBe(10);
      expect(await acceptedAt(route, ip, 9, 12)).toBe(0);
    });

    it('serves a client that stays under a pace in every window (positive control)', async () => {
      const route = pacedRoute();
      const ip = randomIp();

      // Nine requests per five minutes for three windows: the row opens late in each and must end with it.
      let accepted = 0;
      for (let request = 0; request < 27; request++) accepted += await acceptedAt(route, ip, (request * 5) / 9, 1);

      expect(accepted).toBe(27);
    });
  });
});

/** The budget's report must match what the limiter rejects: a client paces background reads by it. */
describe('a reported budget', () => {
  const left = (response: Response) => {
    const [, remaining, seconds] = response.headers.get('ratelimit')?.match(/^"[\w-]+";r=(\d+);t=(\d+)$/) ?? [];
    return remaining === undefined ? null : { remaining: Number(remaining), seconds: Number(seconds) };
  };

  it('must not report a budget other than the one the limiter rejects at, in process or past it in the database', async () => {
    // The read limiter's shape, scaled down: the first 7 count in process, the rest in the database.
    const route = guardedRoute('limit', 200, { points: 10, duration: 60 * 5, blockDuration: 0 }, { countsInProcess: true, reportsRateLimit: true });
    const ip = randomIp();

    const reports: (number | null)[] = [];
    for (let attempt = 0; attempt < 10; attempt++) {
      const response = await route.attempt(ip);
      expect(response.headers.get('ratelimit-policy')).toMatch(/^"[\w-]+";q=10;w=300$/);
      const report = left(response);
      expect(report?.seconds).toBeGreaterThan(0);
      expect(report?.seconds).toBeLessThanOrEqual(300);
      reports.push(report?.remaining ?? null);
    }

    expect(reports).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
    expect((await route.attempt(ip)).status).toBe(429);
  });

  it('must not reject without identifying the limiter that rejected, one that reports its budget or not, one that counts failures too', async () => {
    const limits = { points: 1, duration: 60, blockDuration: 0 };
    const routes = [
      guardedRoute('limit', 200, limits, { reportsRateLimit: true }),
      guardedRoute('limit', 200, limits),
      guardedRoute('fail', 401, { ...limits, blockDuration: 60 }),
    ];
    for (const route of routes) {
      const ip = randomIp();
      await route.attempt(ip);
      const rejected = await route.attempt(ip);

      expect(rejected.status).toBe(429);
      expect(rejected.headers.get('ratelimit')).toMatch(/^"burst_[\w-]+";r=0;t=[1-9]\d*$/);
      expect(rejected.headers.get('ratelimit-policy')).toMatch(/^"burst_[\w-]+";q=1;w=60$/);
    }
  });

  it('must not report a budget via a limiter that does not opt in', async () => {
    const route = guardedRoute('limit', 200, { points: 10, duration: 60 * 5, blockDuration: 0 }, { countsInProcess: true });
    const response = await route.attempt(randomIp());

    expect(response.status).toBe(200);
    expect(response.headers.get('ratelimit')).toBeNull();
  });
});

/**
 * An attempt counted before the handler runs must never lock anyone out by itself: a burst past the budget is rejected
 * while it is in flight, and once its responses are in, only the outcomes the bucket counts remain.
 */
describe('a parallel burst past the budget', () => {
  it('must not lock a client out via a parallel burst of successes past a failure budget', async () => {
    // An OAuth callback's success is a 302 and a passkey sign-in's a 204: a series neither counts nor resets on them.
    for (const [mode, status] of [
      ['failseries', 302],
      ['failseries', 204],
      ['fail', 200],
    ] as const) {
      const route = guardedRoute(mode, status);
      const ip = randomIp();

      const statuses = await burst(route, ip, budget.points + 5);
      expect(statuses, `${mode} ${status}`).toContain(429);
      expect(route.reached(), `${mode} ${status}`).toBeLessThanOrEqual(budget.points);

      expect((await route.attempt(ip)).status, `${mode} ${status}`).toBe(status);
      expect((await bucketOf(route.limiter, ip))?.points ?? 0, `${mode} ${status}`).toBe(0);
    }
  });

  it('must not lock a sender out via a parallel burst of failed sends past a success budget', async () => {
    // The email spam limiter's shape: ten successful sends per hour, here every one rejected by validation.
    const route = guardedRoute('success', 400, { points: 10, duration: 60 * 60, blockDuration: 60 * 30 });
    const ip = randomIp();

    const statuses = await burst(route, ip, 15);
    expect(statuses).toContain(429);

    expect((await route.attempt(ip)).status).toBe(400);
    expect((await bucketOf(route.limiter, ip))?.points ?? 0).toBe(0);
  });

  it('must not block a key via one failure returned while successes fill the budget', async () => {
    const route = guardedRoute('fail', 200);
    const ip = randomIp();

    // One quick failure among slower successes that hold the rest of the budget until after it returns.
    const statuses = await Promise.all([
      route.attempt(ip, { failFast: true }).then((response) => response.status),
      ...Array.from({ length: budget.points - 1 }, () => route.attempt(ip).then((response) => response.status)),
    ]);
    expect(statuses).toEqual([401, ...Array(budget.points - 1).fill(200)]);

    expect((await route.attempt(ip)).status).toBe(200);
    expect((await bucketOf(route.limiter, ip))?.points).toBe(1);
  });

  it('still blocks the key after a parallel burst of failures past the budget (positive control)', async () => {
    for (const mode of ['failseries', 'fail'] as const) {
      const route = guardedRoute(mode, 401);
      const ip = randomIp();

      const statuses = await burst(route, ip, budget.points + 5);
      expect(statuses.filter((status) => status === 401).length, mode).toBe(budget.points);
      expect(statuses.filter((status) => status === 429).length, mode).toBe(5);

      const rejected = await route.attempt(ip);
      expect(rejected.status, mode).toBe(429);
      // Blocked from the last failure for the block duration, in every process alike.
      const blockSeconds = (((await bucketOf(route.limiter, ip))?.expire?.getTime() ?? 0) - Date.now()) / 1000;
      expect(blockSeconds, mode).toBeGreaterThan(budget.blockDuration - 60);
      expect(blockSeconds, mode).toBeLessThanOrEqual(budget.blockDuration);
    }
  });

  it('still rejects a sender whose successful sends spent the budget (positive control)', async () => {
    const route = guardedRoute('success', 200, { points: 10, duration: 60 * 60, blockDuration: 60 * 30 });
    const ip = randomIp();

    expect(await burst(route, ip, 15)).toContain(429);
    expect((await route.attempt(ip)).status).toBe(429);
  });
});
