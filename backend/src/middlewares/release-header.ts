// review:unreviewed

import type { MiddlewareHandler } from 'hono';
import { releaseHeader } from 'shared/release-header';
import type { Env, RequestContext } from '#/core/context';
import { env } from '#/env';

/** Sets the API release header on every response (including errors) for stale-client detection. */
export const releaseHeaderMiddleware: MiddlewareHandler<Env> = async (ctx, next) => {
  await next();
  ctx.res.headers.set(releaseHeader, env.RELEASE_SHA);
};

/** Whether the request specifies a different release than this API (false when header is absent). */
export const isFromAnotherRelease = (ctx: RequestContext): boolean => {
  const named = ctx.req.header(releaseHeader);
  return !!named && named !== env.RELEASE_SHA;
};
