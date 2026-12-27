// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import { getPath as requestPath } from 'hono/utils/url';
import { appBackendServicePaths, appConfig, servicePaths } from 'shared';
import { AppError } from '#/core/app-error';
import type { Env } from '#/core/context';
import { routablePath } from '#/core/openapi-validation';
import { appErrorHandler } from '#/lib/error-handler';
import { healthEndpoint } from '#/lib/health';
import { isFromAnotherRelease } from '#/middlewares/release-header';
import { requestMiddlewares } from '#/middlewares/request-middlewares';
import { defaultHook } from '#/utils/default-hook';

/** Prefixes the load balancer keeps on same-origin requests; each is stripped once before routing. */
const mountedPrefixes = [servicePaths.backend, servicePaths.mcp, ...Object.values<string>(appBackendServicePaths)];

/** The path a request routes at; it must never throw, because Hono calls it outside its error handling. */
const routedPath = (request: Request) => {
  const path = requestPath(request);
  const prefix = mountedPrefixes.find((mounted) => path === mounted || path.startsWith(`${mounted}/`));
  const inner = prefix ? path.slice(prefix.length) || '/' : path;
  return routablePath(inner) ?? inner;
};

/**
 * A base app with global middlewares, health, not-found and error handling; `ctx.req.path` is the routed path.
 * A service folded into the API process builds its own base app: a Hono app takes no routes after its first request.
 */
export function createBaseApp() {
  const app = new OpenAPIHono<Env>({ defaultHook, getPath: routedPath });

  app.get('/favicon.ico', (ctx) => ctx.redirect(`${appConfig.frontendUrl}/favicon.ico`, 301));

  app.route('/', requestMiddlewares);

  app.route('/', healthEndpoint);

  app.notFound((ctx) => {
    // A page on another release may ask for a route this release lacks.
    if (isFromAnotherRelease(ctx)) throw new AppError(400, 'update_required', 'warn');
    throw new AppError(404, 'route_not_found', 'warn');
  });

  app.onError(appErrorHandler);

  return app;
}

/** The API's app. */
export const baseApp = createBaseApp();
