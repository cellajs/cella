// review status:unreviewed

import { type ConfigSwitch, isSwitchOn } from 'shared';
import { AppError } from '#/core/error';
import type { XMiddlewareHandler } from '#/core/openapi-extensions';
import { xMiddleware } from '#/core/x-middleware';

/**
 * Refuses a request while its config switch is off.
 * @throws AppError 404 `route_not_found` for a service, feature flag or product, as if the route did not exist.
 * @throws AppError 400 `forbidden_auth_method` for a sign-in method, `unsupported_oauth` for an OAuth provider.
 */
export const requireSwitchOn = (on: ConfigSwitch): void => {
  if (isSwitchOn(on)) return;
  if (!('authMethod' in on)) throw new AppError(404, 'route_not_found', 'warn');
  if (on.provider) throw new AppError(400, 'unsupported_oauth', 'warn', { meta: { authMethod: on.provider } });
  throw new AppError(400, 'forbidden_auth_method', 'warn', { meta: { authMethod: on.authMethod } });
};

/** Enforces a route's `xEnabledBy`; `createXRoute` runs it before the route's guards. */
export const configSwitchMiddleware = (on: ConfigSwitch): XMiddlewareHandler =>
  xMiddleware({ functionName: 'xEnabledBy', errors: ['authMethod' in on ? 400 : 404] }, async (_ctx, next) => {
    requireSwitchOn(on);
    await next();
  });
