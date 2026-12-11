// review status:unreviewed

import { RateLimiterDrizzle, RateLimiterMemory } from 'rate-limiter-flexible';
import { rateLimitsTable } from '#/middlewares/rate-limiter/rate-limits-db';
import { db } from '../data/db';
import { env } from '../env';
import { log } from '../lib/pino';

/** 20 connections per minute per user, in every store. */
const connectionBudget = { keyPrefix: 'yjs_ws', points: 20, duration: 60 };

/** Counts in the backend's `rate_limits` table, and in memory while the database is unreachable. */
const connectionLimiter = env.NODB
  ? new RateLimiterMemory(connectionBudget)
  : new RateLimiterDrizzle({
      ...connectionBudget,
      storeClient: db,
      schema: rateLimitsTable,
      blockDuration: 0,
      insuranceLimiter: new RateLimiterMemory(connectionBudget),
      inMemoryBlockOnConsumed: connectionBudget.points,
    });

/** Spends one connection of the user's budget; false when the budget is spent. */
export async function checkConnectionRate(userId: string): Promise<boolean> {
  try {
    await connectionLimiter.consume(userId);
    return true;
  } catch {
    log.warn('WS connection rate limited', { userId });
    return false;
  }
}
