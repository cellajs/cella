// review status:unreviewed

import { xMiddleware } from '#/core/x-middleware';
import { baseDb } from '#/db/db';

/**
 * No sign-in; RLS hides product and document rows from `baseDb` outside a transaction.
 * Channel, membership and account tables stay readable: a public handler filters them itself.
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
