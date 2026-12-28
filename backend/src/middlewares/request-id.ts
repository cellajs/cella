// review:unreviewed

import type { MiddlewareHandler } from 'hono';
import { requestIdHeader } from 'shared/api-constants';
import { generateId } from 'shared/utils/entity-id';
import type { Env } from '#/core/context';

/** Generates a unique request id and sets it on the context and response header. */
export const setRequestId: MiddlewareHandler<Env> = (ctx, next) => {
  // A UUID v7 carries its time: a log search for a pasted request id reads the minutes after it first.
  const requestId = generateId();
  ctx.set('requestId', requestId);
  ctx.header(requestIdHeader, requestId);
  return next();
};
