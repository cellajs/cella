import { eq } from 'drizzle-orm';
import { type Context, Hono } from 'hono';
import { nanoid } from 'nanoid';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '#/core/context';
import { getAdminDb } from '#/db/db';
import { rateLimitsTable } from '#/middlewares/rate-limiter/rate-limits-db';
import type { RateLimiterOpts, RateLimitMode } from '#/middlewares/rate-limiter/types';

// Undo the setup.ts mock: these tests drive the real middleware against the real database store.
vi.unmock('#/middlewares/rate-limiter/core');

const { rateLimiter } = await import('#/middlewares/rate-limiter/core');
const { subjectSegment } = await import('#/middlewares/rate-limiter/helpers');
const { appErrorHandler } = await import('#/lib/error');

const budget = { points: 5, duration: 60 * 60, blockDuration: 60 * 30 };

/** How the handler answers: a JSON status, a sign-in's 204 or an OAuth callback's redirect. */
type Answer = 200 | 204 | 302 | 400 | 401;

/**
 * A route behind a fresh limiter whose handler counts its runs and answers with `status`, or 401 at once for a request
 * sent with `failFast`. A request costs the points its `cost` says, 1 by default. While held, a request stays in the
 * handler until `release`.
 */
function guardedRoute(
  mode: RateLimitMode,
  status: Answer,
  limits: typeof budget = budget,
  opts: Pick<RateLimiterOpts, 'getPointsBudget' | 'countsInProcess' | 'reportsBudget'> = {},
) {
  const getConsumePoints = (ctx: Context<Env>) => Number(ctx.req.header('x-cost') ?? 1);
  const limiter = rateLimiter(mode, `burst_${nanoid(8)}`, ['ip'], { limits, getConsumePoints, ...opts });
  const app = new Hono<Env>();
  app.onError(appErrorHandler);
  let reached = 0;
  let held: Promise<void> | null = null;
  let release = () => {};
  app.post('/attempt', limiter, async (ctx) => {
    reached++;
    if (ctx.req.header('x-fail-fast')) return ctx.json({}, 401);
    // The handler's own work (verifying a code, reading a token), which the rest of the burst overlaps.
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
/**
 * Sends `size` requests at once and holds each one that reaches the handler until every other one is refused or held
 * too, so the whole burst is in flight together however slowly the database answers.
 */
async function burst(route: ReturnType<typeof guardedRoute>, ip: string, size: number) {
  const reachedBefore = route.reached();
  let answered = 0;
  route.hold();
  const statuses = Array.from({ length: size }, () =>
    route.attempt(ip).then((response) => {
      answered++;
      return response.status;
    }),
  );
  try {
    await vi.waitFor(() => expect(answered + route.reached() - reachedBefore).toBe(size), { timeout: 10_000 });
  } finally {
    route.release();
  }
  return Promise.all(statuses);
}

/** The bucket's row for `ip`, read past RLS. */
const bucketOf = async (limiter: { keyPrefix: string }, ip: string) => {
  const [row] = await getAdminDb('rate limit test')
    .select()
    .from(rateLimitsTable)
    .where(eq(rateLimitsTable.key, `${limiter.keyPrefix}:${subjectSegment('ip', ip)}`));
  return row;
};

/**
 * A fail-mode budget (TOTP codes, token links, address probes) must hold against a parallel burst, not only against
 * requests sent one after another: every request of a burst passes a check that runs before any failure is recorded.
 */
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

    const refused = await route.attempt(ip);
    expect(refused.status).toBe(429);
    // Every process reads the same block, and the lockout mail announces the same length.
    const row = await bucketOf(route.limiter, ip);
    const blockSeconds = ((row?.expire?.getTime() ?? 0) - Date.now()) / 1000;
    expect(blockSeconds).toBeGreaterThan(budget.blockDuration - 60);
    expect(blockSeconds).toBeLessThanOrEqual(budget.blockDuration);
    expect(Number(refused.headers.get('retry-after'))).toBeLessThanOrEqual(budget.blockDuration);
  });

  it('must not keep a key blocked in this process after its block ended in the database', async () => {
    const route = guardedRoute('failseries', 401);
    const ip = randomIp();
    for (let attempt = 0; attempt <= budget.points; attempt++) await route.attempt(ip);

    // The block runs out, as it does for every other process reading the database.
    await getAdminDb('rate limit test')
      .update(rateLimitsTable)
      .set({ expire: new Date(Date.now() - 1000) })
      .where(eq(rateLimitsTable.key, `${route.limiter.keyPrefix}:${subjectSegment('ip', ip)}`));

    // A fresh budget: the process holds no block of its own that outlives the one in the database.
    const statuses: number[] = [];
    for (let attempt = 0; attempt <= budget.points; attempt++) statuses.push((await route.attempt(ip)).status);
    expect(statuses).toEqual([...Array(budget.points).fill(401), 429]);
  });

  it('counts no successful attempt against the budget (positive control)', async () => {
    for (const mode of ['failseries', 'fail'] as const) {
      const succeeding = guardedRoute(mode, 200);
      const ip = randomIp();

      // More successes than the budget, sent one after another, and a burst of successes within the budget.
      for (let attempt = 0; attempt < 12; attempt++) expect((await succeeding.attempt(ip)).status, mode).toBe(200);
      expect(await burst(succeeding, ip, budget.points), mode).toEqual(Array(budget.points).fill(200));
      expect(succeeding.reached(), mode).toBe(12 + budget.points);

      // The failure budget is still whole on that key: a success resets a series, and gives its attempt back otherwise.
      expect((await bucketOf(succeeding.limiter, ip))?.points ?? 0, mode).toBe(0);
    }
  });
});

/**
 * The other modes hold a budget of sends (magic links per address, emails per user) that a parallel burst must not
 * pass either: `limit` counts before the handler, `success` counted only after it.
 */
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

/**
 * The points limiter counts in process while a key is under 80% of its tenant budget and in the database past that. The
 * static ceiling must hold across both: for every request sent after the bucket is spent, and in every window.
 */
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

  it('must not reopen a tenant budget via a bulk request refused after requests counted in process', async () => {
    // A tenant budget of 10 below the ceiling: 7 requests pass in process, then a 4-row bulk create is refused.
    const route = guardedRoute(
      'limit',
      200,
      { points: 5000, duration: 60 * 60, blockDuration: 0 },
      { getPointsBudget: () => 10, countsInProcess: true },
    );
    const ip = randomIp();
    for (let attempt = 0; attempt < 7; attempt++) expect((await route.attempt(ip)).status).toBe(200);

    expect((await route.attempt(ip, { cost: 4 })).status).toBe(429);
    // The seven reach the row with the refusal; the refused four do not.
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

    /** Sends `count` requests one after another at `minute` on the clock; returns how many were accepted. */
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

      // The next hour's budget, spent at its start...
      expect(await acceptedAt(route, ip, 61, 12)).toBe(10);
      // ...stays spent for that hour: a row with an hour of its own, opened at minute 50, would restart here.
      expect(await acceptedAt(route, ip, 111, 12)).toBe(0);

      // Positive control: the hour after brings the budget back.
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

    /** The sync-read limiter's shape, scaled down: a pace in a five-minute window with no block, counted in process. */
    const pacedRoute = () => guardedRoute('limit', 200, { points: 10, duration: 60 * 5, blockDuration: 0 }, { countsInProcess: true });

    it('must not accept more than a pace allows in its window via a budget handed out again inside it', async () => {
      const route = pacedRoute();
      const ip = randomIp();

      expect(await acceptedAt(route, ip, 0, 12)).toBe(10);
      // Spent at the window's start: no block ends inside it, so nothing passes until it is over.
      expect(await acceptedAt(route, ip, 1, 12)).toBe(0);
      expect(await acceptedAt(route, ip, 4.9, 12)).toBe(0);

      // Positive control: the next window brings the budget back, an hour or a block never asked for.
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

/** A client paces background reads by what the budget reports, so the report must match what the limiter refuses. */
describe('a reported budget', () => {
  const left = (response: Response) => {
    const [, remaining, seconds] = response.headers.get('ratelimit')?.match(/^"[\w-]+";r=(\d+);t=(\d+)$/) ?? [];
    return remaining === undefined ? null : { remaining: Number(remaining), seconds: Number(seconds) };
  };

  it('must not report a budget other than the one the limiter refuses at, in process or past it in the database', async () => {
    // The read limiter's shape, scaled down: the first 7 count in process, the rest in the database.
    const route = guardedRoute('limit', 200, { points: 10, duration: 60 * 5, blockDuration: 0 }, { countsInProcess: true, reportsBudget: true });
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

  // A client books a refusal to the budget it names: a refused GET booked to none held every read as the read budget's.
  it('must not refuse without naming the limiter that refused, one that reports its budget or not, one that counts failures too', async () => {
    const limits = { points: 1, duration: 60, blockDuration: 0 };
    const routes = [
      guardedRoute('limit', 200, limits, { reportsBudget: true }),
      guardedRoute('limit', 200, limits),
      guardedRoute('fail', 401, { ...limits, blockDuration: 60 }),
    ];
    for (const route of routes) {
      const ip = randomIp();
      await route.attempt(ip);
      const refused = await route.attempt(ip);

      expect(refused.status).toBe(429);
      expect(refused.headers.get('ratelimit')).toMatch(/^"burst_[\w-]+";r=0;t=[1-9]\d*$/);
      expect(refused.headers.get('ratelimit-policy')).toMatch(/^"burst_[\w-]+";q=1;w=60$/);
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
 * An attempt counted before the handler runs must never lock anyone out by itself: a burst past the budget is refused
 * while it is in flight, and once it is answered only the outcomes the bucket counts remain.
 */
describe('a parallel burst past the budget', () => {
  it('must not lock a client out via a parallel burst of successes past a failure budget', async () => {
    // OAuth callbacks answer a success with a redirect and passkey sign-ins with 204, which a series neither counts nor
    // resets; `fail` gives a success back.
    for (const [mode, answer] of [
      ['failseries', 302],
      ['failseries', 204],
      ['fail', 200],
    ] as const) {
      const route = guardedRoute(mode, answer);
      const ip = randomIp();

      const statuses = await burst(route, ip, budget.points + 5);
      // The burst outran the budget while it was in flight...
      expect(statuses, `${mode} ${answer}`).toContain(429);
      expect(route.reached(), `${mode} ${answer}`).toBeLessThanOrEqual(budget.points);

      // ...and nothing failed: the next request passes, and the bucket holds nothing.
      expect((await route.attempt(ip)).status, `${mode} ${answer}`).toBe(answer);
      expect((await bucketOf(route.limiter, ip))?.points ?? 0, `${mode} ${answer}`).toBe(0);
    }
  });

  it('must not lock a sender out via a parallel burst of failed sends past a success budget', async () => {
    // The email spam limiter's shape: ten successful sends per hour, here every one refused by validation.
    const route = guardedRoute('success', 400, { points: 10, duration: 60 * 60, blockDuration: 60 * 30 });
    const ip = randomIp();

    const statuses = await burst(route, ip, 15);
    expect(statuses).toContain(429);

    expect((await route.attempt(ip)).status).toBe(400);
    expect((await bucketOf(route.limiter, ip))?.points ?? 0).toBe(0);
  });

  it('must not block a key via one failure answered while successes fill the budget', async () => {
    const route = guardedRoute('fail', 200);
    const ip = randomIp();

    // One quick failure among slower successes that hold the rest of the budget until after it is answered.
    const statuses = await Promise.all([
      route.attempt(ip, { failFast: true }).then((response) => response.status),
      ...Array.from({ length: budget.points - 1 }, () => route.attempt(ip).then((response) => response.status)),
    ]);
    expect(statuses).toEqual([401, ...Array(budget.points - 1).fill(200)]);

    // One failure of five: the key takes more attempts, and the failure stays counted.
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

      const refused = await route.attempt(ip);
      expect(refused.status, mode).toBe(429);
      // Blocked from the last failure for the block duration, in every process alike.
      const blockSeconds = (((await bucketOf(route.limiter, ip))?.expire?.getTime() ?? 0) - Date.now()) / 1000;
      expect(blockSeconds, mode).toBeGreaterThan(budget.blockDuration - 60);
      expect(blockSeconds, mode).toBeLessThanOrEqual(budget.blockDuration);
    }
  });

  it('still refuses a sender whose successful sends spent the budget (positive control)', async () => {
    const route = guardedRoute('success', 200, { points: 10, duration: 60 * 60, blockDuration: 60 * 30 });
    const ip = randomIp();

    expect(await burst(route, ip, 15)).toContain(429);
    expect((await route.attempt(ip)).status).toBe(429);
  });
});
