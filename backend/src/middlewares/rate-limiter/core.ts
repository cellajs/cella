// review:unreviewed

import type { GuardContext } from '#/core/context';
import { AppError } from '#/core/error';
import { xMiddleware } from '#/core/x-middleware';
import {
  extractIdentifiers,
  getRateLimiterInstance,
  keyPartOf,
  refuseRateLimited,
  reportBudget,
  reserveAttempt,
} from '#/middlewares/rate-limiter/buckets';
import { adoptDbCount, localCount, maxWindowMs, takeDebt, tryFastConsume, windowSecondsLeft } from '#/middlewares/rate-limiter/points-cache';
import { blockSecondsOf, reserveTiers, settleTiers, slowTier } from '#/middlewares/rate-limiter/tiers';
import type {
  BudgetOpts,
  Outcome,
  OutcomeOpts,
  RateLimiterHandler,
  RateLimiterOpts,
  RateLimitKeyPart,
  RateLimitMode,
  RateLimitPolicy,
  Tier,
} from '#/middlewares/rate-limiter/types';
import { recordSecurityEvent } from '#/modules/activities/record-security-event';

const defaultOptions = {
  points: 10,
  duration: 60 * 60,
  blockDuration: 60 * 30,
  successStatusCodes: [200, 201],
  failStatusCodes: [401, 403, 404],
};

/**
 * `limit` counts every request, `success` and `fail` count by response status, and `failseries` resets on a success.
 * Each mode counts an attempt before the handler runs: a parallel burst reaches the handler at most `points` times.
 * @param key - Rate-limit namespace.
 */
export const rateLimiter = <M extends RateLimitMode>(
  mode: M,
  key: string,
  identifiers: RateLimitKeyPart[],
  opts?: M extends 'limit' ? BudgetOpts : OutcomeOpts,
): RateLimiterHandler => {
  const options: RateLimiterOpts = opts ?? {};
  const {
    limits,
    functionName,
    name,
    description,
    refusalType,
    exempt,
    getConsumePoints,
    getPointsBudget,
    countsInProcess,
    reportsBudget,
    failureEvent,
  } = options;
  const config = { ...defaultOptions, ...limits };
  const keyPrefix = `${key}_${mode}`;
  const fastPath = mode === 'limit' && countsInProcess === true;
  /** The limiter's window, at most the hour the in-process counter keeps an idle key. */
  const windowMs = config.duration * 1000;
  if (fastPath && windowMs > maxWindowMs) throw new Error(`${keyPrefix}: counting in process needs a window of at most an hour`);
  if (mode === 'limit' && limits?.blockDuration) throw new Error(`${keyPrefix}: a limit refuses until its window ends; a block needs a fail mode`);
  if (reportsBudget && mode !== 'limit') throw new Error(`${keyPrefix}: only a limit reports its budget`);
  const isFailMode = mode === 'fail' || mode === 'failseries';
  const store = getRateLimiterInstance({ ...config, keyPrefix });
  const policy: RateLimitPolicy = { mode, points: config.points, duration: config.duration };
  if (isFailMode) policy.blockDuration = blockSecondsOf(config);
  const tiers: Tier[] =
    mode === 'limit' ? [] : [{ store, limits: config, counts: isFailMode ? 'fail' : 'success', resetsOnSuccess: mode === 'failseries' }];
  if (isFailMode) tiers.push(slowTier(keyPrefix));

  // A bare `actorId` part has no fallback in a chain: the route needs a guard that sets the actor.
  const requires: GuardContext[] | undefined = identifiers.includes('actorId') ? ['actor'] : undefined;
  const handler = xMiddleware(
    {
      functionName: functionName ?? `${key}Limiter`,
      type: 'x-rate-limiter',
      errors: [400, 429],
      requires,
      name: name ?? key,
      description,
      policy,
    },
    async (ctx, next) => {
      const extractedIdentifiers = await extractIdentifiers(ctx, identifiers.flat());

      let rateLimitKey = '';

      for (const part of identifiers) {
        const chain = Array.isArray(part) ? part : [part];
        const identifier = chain.find((id) => extractedIdentifiers[id]);
        const value = identifier && extractedIdentifiers[identifier];

        if (!identifier || !value) {
          if (Array.isArray(part) || part === 'ip' || part === 'email') {
            throw new AppError(400, 'invalid_request', 'warn');
          }
          continue;
        }

        // IPv6 counts by its /64: rotating addresses inside that block cannot evade a limit.
        rateLimitKey += keyPartOf(identifier, value);
      }

      // An empty key would share one bucket across all traffic: the limiter is misconfigured.
      if (!rateLimitKey) throw new AppError(400, 'invalid_request', 'warn');

      if (exempt && (await exempt(ctx, extractedIdentifiers))) {
        await next();
        return;
      }

      if (mode === 'limit') {
        // Clamp the tenant budget per request: the store, shared by every limiter with this prefix, stays unchanged.
        const consumePoints = getConsumePoints ? await getConsumePoints(ctx) : 1;
        const tenantBudget = getPointsBudget ? getPointsBudget(ctx) : null;
        const effectiveBudget = Math.min(tenantBudget ?? config.points, config.points);

        // An in-process counter skips the database while the key is well under budget.
        const fastKey = `${keyPrefix}:${rateLimitKey}`;
        if (fastPath && tryFastConsume(fastKey, consumePoints, effectiveBudget, windowMs) === 'allow') {
          await next();
          // Read after the handler: requests that ran alongside it are in the count too.
          const count = reportsBudget ? localCount(fastKey) : null;
          if (count) reportBudget(ctx, key, effectiveBudget, config.duration, effectiveBudget - count.consumed, count.msLeft);
          return;
        }

        // A new row takes the time left in the in-process window: both counts restart together.
        const duration = fastPath ? windowSecondsLeft(fastKey, windowMs) : config.duration;
        // Unflushed fast-path points count with this request, refused or not; otherwise `adoptDbCount` undercounts.
        const debt = fastPath ? takeDebt(fastKey) : 0;
        const taken = await reserveAttempt(store, rateLimitKey, { points: effectiveBudget, duration }, consumePoints, debt);
        if (fastPath) adoptDbCount(fastKey, taken.state.consumedPoints, taken.state.msBeforeNext, windowMs);
        if (!taken.allowed) {
          // Every refusal names its limiter: a client books the wait to that budget alone.
          reportBudget(ctx, key, effectiveBudget, config.duration, 0, taken.state.msBeforeNext);
          return refuseRateLimited(taken.state, refusalType);
        }

        await next();
        const { consumedPoints, msBeforeNext } = taken.state;
        if (reportsBudget) reportBudget(ctx, key, effectiveBudget, config.duration, effectiveBudget - consumedPoints, msBeforeNext);
        return;
      }

      const reservation = await reserveTiers(tiers, rateLimitKey, refusalType).catch((error: unknown) => {
        if (error instanceof AppError) reportBudget(ctx, key, policy.points, policy.duration, 0, Number(error.meta?.retryAfter) * 1000);
        throw error;
      });

      // A handler that throws past the error handler leaves the attempt counted.
      await next();

      // An error answered with a redirect responds 302: the outcome is the error's own status.
      const status = ctx.var.errorStatus ?? ctx.res.status;
      const outcome: Outcome = config.failStatusCodes.includes(status) ? 'fail' : config.successStatusCodes.includes(status) ? 'success' : 'other';
      const lockedOut = await settleTiers(reservation, outcome);
      if (outcome === 'fail' && failureEvent) {
        const { user } = ctx.var;
        await recordSecurityEvent(failureEvent, {
          outcome: 'failed',
          subject: user && { entityType: 'user', id: user.id },
          details: { limiter: keyPrefix, status, lockedOut: lockedOut.length > 0 },
        });
      }
    },
  );

  return Object.assign(handler, { keyPrefix, buckets: mode === 'limit' ? [{ store, limits: config }] : tiers });
};
