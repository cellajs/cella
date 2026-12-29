// review:unreviewed

import type { MiddlewareHandler } from 'hono';
import { routePath } from 'hono/route';
import { appConfig } from 'shared';
import type { Env } from '#/core/context';
import { requestLogger } from '#/lib/pino';
import { isBenchTraffic } from '#/utils/logger';

/** Logs each request with timing, status, user and session id, and the `requestId` an earlier middleware sets. */
export const requestLoggerMiddleware: MiddlewareHandler<Env> = async (ctx, next) => {
  const start = Date.now();
  const { url, method } = ctx.req;
  // The logger redacts tokens in the path and query, as in every string of a line.
  const path = url.replace(appConfig.apiUrl, '');

  await next();

  const status = ctx.res.status;
  const responseTime = Date.now() - start;
  const { user, organizationId, requestId, session } = ctx.var;
  // Absent without a user: on every line a `userId` is a user's id.
  const userId = user?.id;
  const sessionId = session?.id;

  // Outside production, bench traffic logs its server errors alone.
  if (isBenchTraffic(userId, organizationId) && status < 500) return;

  const logData = { requestId, method, url: path, status, responseTime, userId, sessionId };
  // Message uses the route pattern, never the raw path (which may hold a token).
  const message = `${method} ${routePath(ctx, -1)} ${status} ${responseTime} ms`;

  if (status >= 500) requestLogger.error(logData, message);
  else if (status >= 400) requestLogger.warn(logData, message);
  else requestLogger.info(logData, message);
};
