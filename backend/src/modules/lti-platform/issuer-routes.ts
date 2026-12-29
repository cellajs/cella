// review:unreviewed

import { Hono } from 'hono';
import type Provider from 'oidc-provider';
import { servicePaths } from 'shared';
import { AppError } from '#/core/app-error';
import type { Env, RequestContext } from '#/core/context';
import { appErrorHandler } from '#/lib/error-handler';
import { dynamicBodyLimit } from '#/middlewares/body-limit';
import { configSwitchMiddleware } from '#/middlewares/config-switch';
import { ltiLaunchLimiter, ltiToolRegistrationLimiter } from '#/middlewares/rate-limiter/limiters';
import { setRequestId } from '#/middlewares/request-id';
import { instrumentRequest } from '#/middlewares/request-middlewares';
import { findSession } from '#/modules/auth/core';
import { autoPostPage, launchRejectionPage } from '#/modules/lti-platform/helpers/launch-pages';
import { ltiIssuerPaths, ltiPlatformConfiguration } from '#/modules/lti-platform/helpers/platform-offer';
import { authorizeLtiLaunchOp } from '#/modules/lti-platform/operations/authorize-lti-launch';
import { registerLtiToolOp } from '#/modules/lti-platform/operations/register-lti-tool';
import { runWithLogContext } from '#/utils/logger';

/** A registration error shaped by OpenID Connect Dynamic Client Registration, section 3.3. */
const registrationError = (ctx: RequestContext, status: 400 | 401, error: string, description?: string) => {
  if (status === 401) ctx.header('WWW-Authenticate', `Bearer error="${error}"`);
  return ctx.json({ error, ...(description && { error_description: description }) }, status);
};

const bearerToken = (header: string | undefined) => /^Bearer +(\S{1,512})$/i.exec(header ?? '')?.[1];

const authenticationParams = async (ctx: RequestContext): Promise<Record<string, unknown>> =>
  ctx.req.method === 'POST' ? ctx.req.parseBody().catch(() => ({})) : ctx.req.query();

/**
 * The platform's LTI routes under the issuer, beside the provider; each returns 404 while `has.ltiPlatform` is off.
 * The provider's dynamic client registration stays off: these routes admit an LTI tool only with a registration token.
 */
export function createLtiIssuerRoutes(provider: Provider): Hono<Env> {
  const app = new Hono<Env>();
  app.onError(appErrorHandler);
  app.use(instrumentRequest);
  app.use(setRequestId);
  app.use((ctx, next) => runWithLogContext(ctx, next));
  app.use(configSwitchMiddleware({ feature: 'ltiPlatform' }));
  app.use(dynamicBodyLimit);

  app.get(`${servicePaths.oauth}${ltiIssuerPaths.configuration}`, (ctx) =>
    ctx.json(ltiPlatformConfiguration({ jwksUri: provider.urlFor('jwks'), tokenEndpoint: provider.urlFor('token') })),
  );

  app.post(`${servicePaths.oauth}${ltiIssuerPaths.registration}`, ltiToolRegistrationLimiter, async (ctx) => {
    const registrationToken = bearerToken(ctx.req.header('Authorization'));
    if (!registrationToken) return registrationError(ctx, 401, 'invalid_token');
    const body: unknown = await ctx.req.json().catch(() => undefined);
    try {
      return ctx.json(await registerLtiToolOp({ registrationToken, body }), 201);
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      if (err.status === 401) return registrationError(ctx, 401, 'invalid_token');
      if (err.type === 'lti_tool_metadata_invalid') return registrationError(ctx, 400, 'invalid_client_metadata', `Rejected: ${err.meta?.member}`);
      throw err;
    }
  });

  app.on(['GET', 'POST'], `${servicePaths.oauth}${ltiIssuerPaths.authorization}`, ltiLaunchLimiter, async (ctx) => {
    try {
      // The app's own session, never the embedded one: a launch starts on the app's pages.
      const session = await findSession(ctx, { embedded: false });
      return autoPostPage(ctx, await authorizeLtiLaunchOp(await authenticationParams(ctx), session?.session.id ?? null));
    } catch (err) {
      if (!(err instanceof AppError) || err.type !== 'lti_launch_rejected') throw err;
      return launchRejectionPage(ctx, err);
    }
  });

  return app;
}
