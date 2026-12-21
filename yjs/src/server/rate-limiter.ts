// review:reviewed by:flipvanhaaren (2026-12-13, b78d7483)

import { RateLimiterDrizzle, RateLimiterMemory } from 'rate-limiter-flexible';
import { rateLimitsTable } from '#/middlewares/rate-limiter/rate-limits-db';
import { db } from '../data/db';
import { log } from '../lib/pino';

const connectionBudget = { keyPrefix: 'yjs_ws', points: 20, duration: 60 };

// Falls back to in-memory limiting while the database is unreachable.
const connectionLimiter = new RateLimiterDrizzle({
  ...connectionBudget,
  storeClient: db,
  schema: rateLimitsTable,
  blockDuration: 0,
  insuranceLimiter: new RateLimiterMemory(connectionBudget),
  inMemoryBlockOnConsumed: connectionBudget.points,
});

/** Consumes one connection point for `userId`; returns false when rate-limited. */
export async function checkConnectionRate(userId: string): Promise<boolean> {
  try {
    await connectionLimiter.consume(userId);
    return true;
  } catch {
    log.warn('WS connection rate limited', { userId });
    return false;
  }
}
