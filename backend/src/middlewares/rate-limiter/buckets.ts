// review:unreviewed

import { and, eq, gt, gte, lte, or, sql } from 'drizzle-orm';
import { RateLimiterDrizzle, RateLimiterMemory, RateLimiterRes } from 'rate-limiter-flexible';
import { isRecord } from 'shared/utils/as-record';
import type { RequestContext } from '#/core/context';
import { AppError, type ErrorKey } from '#/core/error';
import { baseDb as db } from '#/db/db';
import { env } from '#/env';
import { rateLimitsTable } from '#/middlewares/rate-limiter/rate-limits-db';
import type { Identifiers, LimiterStore, RateLimiterHandler, RateLimitIdentifier } from '#/middlewares/rate-limiter/types';
import { getIp } from '#/utils/get-ip';
import { hashRateLimitIdentifier } from '#/utils/hash-pii';
import { toRateLimitIp } from '#/utils/ip-subnet';
import { ambientRequest, log } from '#/utils/logger';

interface LimiterStoreOpts {
  keyPrefix: string;
  points: number;
  duration: number;
  blockDuration?: number;
}

/** Limiters that share a key prefix share one store and its in-memory state. */
const limiterRegistry = new Map<string, LimiterStore>();

/** Each database store's insurance limiter, for the statements this module runs on `rateLimitsTable` directly. */
const insurances = new WeakMap<RateLimiterDrizzle, RateLimiterMemory>();

/** The database store for a key prefix, created once; an in-memory insurance limiter covers database outages. */
export const getRateLimiterInstance = (options: LimiterStoreOpts): LimiterStore => {
  const existing = limiterRegistry.get(options.keyPrefix);
  if (existing) return existing;

  let instance: LimiterStore;

  if (env.NODB) {
    instance = new RateLimiterMemory(options);
  } else {
    // Fail-open: an unreachable database falls back to `insurance`, and the request never answers 500 for it.
    // The retention sweep (`sweepRules`) deletes aged rows: the store runs no timer of its own.
    const insurance = new RateLimiterMemory(options);
    instance = new RateLimiterDrizzle({
      ...options,
      storeClient: db,
      schema: rateLimitsTable,
      insuranceLimiter: insurance,
      clearExpiredByTimeout: false,
    });
    insurances.set(instance, insurance);
  }

  limiterRegistry.set(options.keyPrefix, instance);
  return instance;
};

const insuranceOf = (store: LimiterStore) => (store instanceof RateLimiterDrizzle ? insurances.get(store) : undefined);

const msUntil = (expire: Date | null) => (expire ? Math.max(expire.getTime() - Date.now(), 0) : -1);

/**
 * Adds `cost` to a bucket's row in one statement; with `within`, an active row takes it only up to `within` points.
 * @returns The row with the cost, or none when `within` refused it.
 */
const addToRow = (key: string, cost: number, duration: number, within?: number) => {
  const now = new Date();
  const expired = lte(rateLimitsTable.expire, now);
  return db
    .insert(rateLimitsTable)
    .values({ key, points: cost, expire: new Date(now.getTime() + duration * 1000) })
    .onConflictDoUpdate({
      target: rateLimitsTable.key,
      set: {
        points: sql`case when ${expired} then ${cost} else ${rateLimitsTable.points} + ${cost} end`,
        expire: sql`case when ${expired} then excluded.expire else ${rateLimitsTable.expire} end`,
      },
      setWhere: within === undefined ? undefined : or(expired, lte(rateLimitsTable.points, within - cost)),
    })
    .returning({ points: rateLimitsTable.points, expire: rateLimitsTable.expire });
};

/**
 * Takes `cost` points from a bucket while its budget lasts; a refusal adds `debt` alone.
 * @returns The bucket with this attempt, or null when its budget cannot hold it.
 */
const takeAttempt = async (
  store: LimiterStore,
  rateLimitKey: string,
  { points, duration }: { points: number; duration: number },
  cost: number,
  debt: number,
): Promise<RateLimiterRes | null> => {
  if (cost > points && !debt) return null;
  if (store instanceof RateLimiterDrizzle) {
    const key = store.getKey(rateLimitKey);
    const [bucket] = cost + debt <= points ? await addToRow(key, cost + debt, duration, points) : [];
    if (bucket) return new RateLimiterRes(Math.max(points - bucket.points, 0), msUntil(bucket.expire), bucket.points);
    if (debt) await addToRow(key, debt, duration);
    return null;
  }
  // In memory each attempt reads back its own count: a parallel burst also takes the budget one point at a time.
  const taken = await store.penalty(rateLimitKey, cost + debt, { customDuration: duration });
  if (taken.consumedPoints <= points) return taken;
  await store.reward(rateLimitKey, cost);
  return null;
};

/** How this process's limiters count in their database store. */
interface LimiterDatabaseGate {
  /** Whether to count in process memory without asking the database. */
  away: () => boolean;
  /** Runs one count in the database; a throw counts the attempt in process memory. */
  run: <T>(count: () => Promise<T>) => Promise<T>;
}

let databaseGate: LimiterDatabaseGate = { away: () => false, run: (count) => count() };

/**
 * Sets the gate for the calling process, at its start; a service folded into the API process leaves this to the API.
 * @public
 */
export const setLimiterDatabaseGate = (gate: LimiterDatabaseGate) => {
  databaseGate = gate;
};

/** An attempt {@link reserveAttempt} counted in `store`, or refused. */
export type AttemptReservation = { allowed: true; store: LimiterStore; state: RateLimiterRes } | { allowed: false; state: RateLimiterRes };

/**
 * Counts an attempt before the work it bounds runs; a spent budget refuses it without counting or blocking.
 * @param cost - Points the attempt takes: one per item on a bulk route, 1 per request for an outcome tier.
 * @param debt - Points the fast path let through since its last count in the store, counted even on a refusal.
 * @returns The store that holds the attempt, which is process memory while the database is down.
 */
export const reserveAttempt = async (
  store: LimiterStore,
  rateLimitKey: string,
  limits: { points: number; duration: number },
  cost = 1,
  debt = 0,
): Promise<AttemptReservation> => {
  let holder = databaseGate.away() ? (insuranceOf(store) ?? store) : store;
  let taken: RateLimiterRes | null;
  try {
    const attempt = () => takeAttempt(holder, rateLimitKey, limits, cost, debt);
    taken = await (holder instanceof RateLimiterDrizzle ? databaseGate.run(attempt) : attempt());
  } catch (err) {
    const insurance = insuranceOf(store);
    if (!insurance) throw err;
    log.warn('Rate limit attempt counted in process memory', { rateLimitKey, err });
    holder = insurance;
    taken = await takeAttempt(holder, rateLimitKey, limits, cost, debt);
  }
  if (taken) return { allowed: true, store: holder, state: taken };
  // Read for Retry-After; a bucket reset, expired or given back since the refusal lets the client retry at once.
  const state = await holder.get(rateLimitKey);
  const spent = state !== null && state.consumedPoints + cost > limits.points;
  return { allowed: false, state: spent ? state : new RateLimiterRes(0, 1000, limits.points) };
};

/**
 * Gives back an attempt whose outcome the bucket does not count, unless the bucket expired or was reset since.
 * @param cost - The points the attempt took.
 */
export const refundAttempt = async (store: LimiterStore, rateLimitKey: string, cost = 1) => {
  if (store instanceof RateLimiterDrizzle) {
    await db
      .update(rateLimitsTable)
      .set({ points: sql`${rateLimitsTable.points} - ${cost}` })
      .where(and(eq(rateLimitsTable.key, store.getKey(rateLimitKey)), gte(rateLimitsTable.points, cost), gt(rateLimitsTable.expire, new Date())));
    return;
  }
  // In memory a bucket reset or expired since the attempt reads back below zero: the refund is undone.
  const refunded = await store.reward(rateLimitKey, cost);
  if (refunded.consumedPoints < 0) await store.penalty(rateLimitKey, cost);
};

/**
 * Blocks a spent bucket for `blockSeconds` and keeps its points: a refund from an attempt in flight reopens the bucket.
 * @returns Whether the bucket was spent and is blocked now.
 */
export const blockSpentBucket = async (store: LimiterStore, rateLimitKey: string, points: number, blockSeconds: number): Promise<boolean> => {
  const now = new Date();
  if (store instanceof RateLimiterDrizzle) {
    const blocked = await db
      .update(rateLimitsTable)
      .set({ expire: new Date(now.getTime() + blockSeconds * 1000) })
      .where(and(eq(rateLimitsTable.key, store.getKey(rateLimitKey)), gte(rateLimitsTable.points, points), gt(rateLimitsTable.expire, now)))
      .returning({ key: rateLimitsTable.key });
    return blocked.length > 0;
  }
  const state = await store.get(rateLimitKey);
  if (!state || state.consumedPoints < points) return false;
  await store.set(rateLimitKey, state.consumedPoints, blockSeconds);
  return true;
};

/**
 * The refusal carries the wait alone: the limiter key names an identifier, which no client needs and no log line repeats.
 * @param type - The limiter's own refusal type, when a client shows a more specific message than "too many requests".
 */
export const refuseRateLimited = (limitState: RateLimiterRes, type: ErrorKey = 'too_many_requests') => {
  const retryAfter = getRetryAfter(limitState.msBeforeNext);
  throw new AppError(429, type, 'warn', { meta: { retryAfter } });
};

/** Seconds to wait, at least 1: clients read `Retry-After: 0` as "retry immediately". */
export const getRetryAfter = (ms: number) => Math.max(1, Math.round(ms / 1000));

/** Appends the IETF httpapi draft's `RateLimit-Policy` and `RateLimit` fields: each reporting limiter adds its own. */
export const reportRateLimit = (ctx: RequestContext, policy: string, quota: number, windowSeconds: number, remaining: number, msLeft: number) => {
  ctx.header('RateLimit-Policy', `"${policy}";q=${quota};w=${windowSeconds}`, { append: true });
  ctx.header('RateLimit', `"${policy}";r=${Math.max(remaining, 0)};t=${Math.max(0, Math.ceil(msLeft / 1000))}`, { append: true });
};

/** One part of a limiter key; `rate_limits` holds an IP or email address only as its HMAC pseudonym. */
export const keyPartOf = (identifier: RateLimitIdentifier, value: string): string => {
  if (identifier === 'ip') return `ip:${hashRateLimitIdentifier('ip', toRateLimitIp(value))}`;
  if (identifier === 'email') return `email:${hashRateLimitIdentifier('email', value)}`;
  return `${identifier}:${value}`;
};

const identifierReaders = {
  // Normalized like validation: variants of one address share a bucket. Zod has not checked the type yet.
  email: async (ctx) => {
    if (!ctx.req.header('content-type')?.includes('application/json')) return null;
    try {
      const body: unknown = await ctx.req.json();
      if (isRecord(body) && typeof body.email === 'string' && body.email) return body.email.toLowerCase().trim();
    } catch {}
    return null;
  },
  ip: (ctx) => getIp(ctx),
  actorId: (ctx) => ctx.var.actor?.id ?? null,
  tenantId: (ctx) => ctx.var.tenantId || null,
} satisfies Record<RateLimitIdentifier, (ctx: RequestContext) => string | null | Promise<string | null>>;

/** The value of each identifier in `identifiersToExtract` from the request, null where it has none. */
export const extractIdentifiers = async (ctx: RequestContext, identifiersToExtract: RateLimitIdentifier[]): Promise<Identifiers> => {
  const results: Identifiers = { email: null, ip: null, actorId: null, tenantId: null };
  for (const identifier of identifiersToExtract) results[identifier] = await identifierReaders[identifier](ctx);
  return results;
};

/** {@link checkRateLimitStatus} for the request's IP. */
export const checkIpRateLimitStatus = (ctx: RequestContext, rateLimiterHandler: RateLimiterHandler) => {
  const ip = getIp(ctx);
  return checkRateLimitStatus(rateLimiterHandler, keyPartOf('ip', ip ?? ''));
};

/** Reports whether the limiter refuses the next request for `rateLimitKey`, without counting one. */
export const checkRateLimitStatus = async (
  { buckets }: RateLimiterHandler,
  rateLimitKey: string,
): Promise<{ isLimited: boolean; retryAfter?: number }> => {
  for (const { store, limits } of buckets) {
    const state = await store.get(rateLimitKey);
    if (state && state.consumedPoints >= limits.points) {
      return { isLimited: true, retryAfter: getRetryAfter(state.msBeforeNext) };
    }
  }
  return { isLimited: false };
};

/** Length of a `{ ids: [...] }` or top-level array body, falling back to 1 so every request costs a point. */
export const bulkBodyLength = async (ctx: RequestContext): Promise<number> => {
  try {
    const contentType = ctx.req.header('content-type');
    if (!contentType?.includes('application/json')) return 1;

    const body = await ctx.req.json<unknown[] | { ids?: unknown } | null>();

    if (Array.isArray(body)) return Math.max(body.length, 1);
    if (body && Array.isArray(body.ids)) return Math.max(body.ids.length, 1);
  } catch {}

  return 1;
};

/**
 * Charges `limiter` for the ambient request, for a library hook that has no request context of its own.
 * @throws AppError 400 `invalid_request` for a request without an identifier the limiter keys on.
 * @throws AppError 429 the limiter's `refusalType` once the budget is spent, with the wait in `meta.retryAfter`.
 * @returns False outside a request, so the caller can refuse the work.
 */
export const chargeLimiter = async (limiter: RateLimiterHandler): Promise<boolean> => {
  const ctx = ambientRequest();
  if (!ctx) return false;
  await limiter(ctx, async () => {});
  return true;
};
