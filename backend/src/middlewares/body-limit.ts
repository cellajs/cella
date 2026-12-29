// review:unreviewed

import type { MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { appConfig } from 'shared';
import { AppError } from '#/core/app-error';
import type { Env } from '#/core/context';

const streamedBodyLimit = bodyLimit({ maxSize: appConfig.maxBodyBytes, onError: tooLarge });

function tooLarge(): never {
  throw new AppError(413, 'body_too_large', 'warn');
}

/**
 * Rejects (413) bodies exceeding `maxBodyBytes` for any Content-Type (JSON routes parse every `+json` type).
 * Checks method and `content-length` first because Hono's `bodyLimit` reads `body` (allocating a native Request on Node).
 */
export const dynamicBodyLimit: MiddlewareHandler<Env> = (ctx, next) => {
  const { method, headers } = ctx.req.raw;
  if (method === 'GET' || method === 'HEAD') return next();
  const length = headers.get('content-length');
  if (length === null || headers.has('transfer-encoding')) return streamedBodyLimit(ctx, next);
  return Number.parseInt(length, 10) > appConfig.maxBodyBytes ? tooLarge() : next();
};
