// review:unreviewed

import type { MiddlewareHandler } from 'hono';
import { isbot } from 'isbot';
import { AppError } from '#/core/app-error';
import type { Env } from '#/core/context';

/** Rejects (400) requests whose User-Agent identifies a bot. */
export const requireNoBot: MiddlewareHandler<Env> = async (ctx, next) => {
  if (isbot(ctx.req.header('user-agent'))) throw new AppError(400, 'maybe_bot', 'warn');
  await next();
};
