// review:unreviewed

import type { MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { appConfig } from 'shared';
import type { Env } from '#/core/context';
import { AppError } from '#/core/error';

const tooLarge = () => {
  throw new AppError(413, 'body_too_large', 'warn');
};

const streamedBodyLimit = bodyLimit({ maxSize: appConfig.maxBodyBytes, onError: tooLarge });

/**
 * Refuses (413) a body past `maxBodyBytes` of any Content-Type: JSON routes parse every `+json` type.
 * The method and a declared length go first: Hono's `bodyLimit` reads `body`, which builds a native request on node.
 */
export const dynamicBodyLimit: MiddlewareHandler<Env> = (ctx, next) => {
  const { method, headers } = ctx.req.raw;
  if (method === 'GET' || method === 'HEAD') return next();
  const length = headers.get('content-length');
  if (length === null || headers.has('transfer-encoding')) return streamedBodyLimit(ctx, next);
  return Number.parseInt(length, 10) > appConfig.maxBodyBytes ? tooLarge() : next();
};
