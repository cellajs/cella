// review:unreviewed

import type { MiddlewareHandler } from 'hono';
import { requestIdHeader } from 'shared/api-constants';
import { generateId } from 'shared/utils/entity-id';
import type { Env } from '#/core/context';
import { ambientRequest } from '#/utils/logger';

/** Sets the request id on the context and response header: a generated one, or that of the request this one is dispatched inside. */
export const setRequestId: MiddlewareHandler<Env> = (ctx, next) => {
  // A UUID v7 carries its time: a log search for a pasted request id reads the minutes after it first.
  const requestId = ambientRequest()?.var.requestId ?? generateId();
  ctx.set('requestId', requestId);
  ctx.header(requestIdHeader, requestId);
  return next();
};
