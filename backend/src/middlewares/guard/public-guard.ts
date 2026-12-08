import { xMiddleware } from '#/core/x-middleware';
import { baseDb } from '#/db/db';

/**
 * No authentication: baseDb without a transaction. RLS denies product and document tables there. Channel, membership
 * and account tables stay readable: a public handler scopes them itself.
 */
export const publicGuard = xMiddleware(
  {
    functionName: 'publicGuard',
    type: 'x-guard',
    security: [],
    provides: ['public'],
    name: 'Public',
    description: 'No sign-in required.',
  },
  async (ctx, next) => {
    ctx.set('db', baseDb);
    await next();
  },
);
