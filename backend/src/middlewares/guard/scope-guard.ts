// review:unreviewed

import { type AccessScope, accessScopes } from 'shared';
import { AppError } from '#/core/app-error';
import type { XMiddlewareHandler } from '#/core/openapi-extensions';
import { xMiddleware } from '#/core/x-middleware';
import { bearerChallenge } from '#/modules/oauth-server/resources';

/**
 * `createXRoute` runs it after the first guard of every route an API key or access token reaches; a session is never narrowed.
 * The engine still checks each entity type a handler touches.
 * @throws AppError 403 `forbidden` with `reason: 'insufficient_scope'` and the route's `scope`, before any row is read.
 *   An access token also gets the step-up challenge (RFC 6750 §3.1); an API key cannot step up.
 */
export const scopeGuard = (scopes: readonly AccessScope[]): XMiddlewareHandler =>
  xMiddleware({ functionName: 'scopeGuard', errors: [403], requires: ['actor'] }, async (ctx, next) => {
    const { actor, tokenResource } = ctx.var;
    const held = actor.scopes;
    if (held && !scopes.some((scope) => accessScopes.covers(held, scope))) {
      const scope = scopes.join(' ');
      if (tokenResource) ctx.header('WWW-Authenticate', bearerChallenge(tokenResource, { error: 'insufficient_scope', scope }));
      throw new AppError(403, 'forbidden', 'warn', { meta: { reason: 'insufficient_scope', scope } });
    }
    await next();
  });
