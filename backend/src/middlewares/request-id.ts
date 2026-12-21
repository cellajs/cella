// review:unreviewed

import type { MiddlewareHandler } from 'hono';
import type { Env } from '#/core/context';

export const requestIdHeader = 'X-Request-Id';

/** Generates a unique request id and sets it on the context and response header. */
export const setRequestId: MiddlewareHandler<Env> = (ctx, next) => {
  const requestId = crypto.randomUUID();
  ctx.set('requestId', requestId);
  ctx.header(requestIdHeader, requestId);
  return next();
};
