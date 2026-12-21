// review:unreviewed

import type { MiddlewareHandler } from 'hono';
import { isbot } from 'isbot';
import type { Env } from '#/core/context';
import { AppError } from '#/core/error';

/** Rejects (400) requests whose User-Agent identifies a bot. */
export const requireNoBot: MiddlewareHandler<Env> = async (ctx, next) => {
  if (isbot(ctx.req.header('user-agent'))) throw new AppError(400, 'maybe_bot', 'warn');
  await next();
};
