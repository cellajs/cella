// review status:unreviewed

import type { MiddlewareHandler } from 'hono';
import { releaseHeader } from 'shared/release-header';
import type { Env, RequestContext } from '#/core/context';
import { env } from '#/env';

/** Names the API's release on every answer, a refusal included: a page on another release then looks for its update. */
export const releaseHeaderMiddleware: MiddlewareHandler<Env> = async (ctx, next) => {
  await next();
  ctx.res.headers.set(releaseHeader, env.RELEASE_SHA);
};

/** Whether the request names a release other than this API's; a request that names none, as a machine client's, does not. */
export const isFromAnotherRelease = (ctx: RequestContext): boolean => {
  const named = ctx.req.header(releaseHeader);
  return !!named && named !== env.RELEASE_SHA;
};
