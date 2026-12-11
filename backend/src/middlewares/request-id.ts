// review status:unreviewed

import type { MiddlewareHandler } from 'hono';
import type { Env } from '#/core/context';

export const requestIdHeader = 'X-Request-Id';

/** Sets the request's id and answers with it; generated here, never taken from the caller: no two requests share an id. */
export const setRequestId: MiddlewareHandler<Env> = (ctx, next) => {
  const requestId = crypto.randomUUID();
  ctx.set('requestId', requestId);
  ctx.header(requestIdHeader, requestId);
  return next();
};
