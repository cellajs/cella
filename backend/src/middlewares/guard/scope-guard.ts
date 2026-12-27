// review:unreviewed

import { type AccessScope, accessScopes } from 'shared';
import { AppError } from '#/core/app-error';
import type { XMiddlewareHandler } from '#/core/openapi-extensions';
import { xMiddleware } from '#/core/x-middleware';

/**
 * `createXRoute` runs it after the first guard of every route an API key or access token reaches; a session is never narrowed.
 * The engine still checks each entity type a handler touches.
 * @throws AppError 403 `forbidden` with `reason: 'insufficient_scope'` and the route's `scope`, before any row is read.
 */
export const scopeGuard = (scopes: readonly AccessScope[]): XMiddlewareHandler =>
  xMiddleware({ functionName: 'scopeGuard', errors: [403], requires: ['actor'] }, async (ctx, next) => {
    const held = ctx.var.actor.scopes;
    if (held && !scopes.some((scope) => accessScopes.covers(held, scope))) {
      throw new AppError(403, 'forbidden', 'warn', { meta: { reason: 'insufficient_scope', scope: scopes.join(' ') } });
    }
    await next();
  });
