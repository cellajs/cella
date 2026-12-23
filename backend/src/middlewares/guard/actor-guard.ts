// review:unreviewed

import { xMiddleware } from '#/core/x-middleware';
import { machineGuard } from '#/middlewares/guard/machine-guard';
import { userGuard } from '#/middlewares/guard/user-guard';
import { asksForEmbeddedSession, getAuthCookie } from '#/modules/auth/core';
import { bearerChallenge } from '#/modules/oauth-server/resources';
import { bearerJwtFrom } from '#/modules/oauth-server/verify-access-token';
import { hasApiKeyHeader } from '#/modules/service-accounts/helpers/api-key';

/** Mount it only on routes whose operations take `ActorContext`: a service actor sets no `ctx.var.user`. */
export const actorGuard = xMiddleware(
  {
    functionName: 'actorGuard',
    type: 'x-guard',
    errors: [401, 403],
    security: [{ cookieAuth: [] }, { apiKey: [] }, { oauth2: [] }],
    provides: ['actor'],
    limiters: machineGuard.__limiters,
    name: 'Actor',
    description: 'Works with a signed-in session, a secret API key or an access token. The request acts as the user or service account behind it.',
  },
  (ctx, next) => {
    if (hasApiKeyHeader(ctx) || bearerJwtFrom(ctx)) return machineGuard(ctx, next);
    // No proof at all: the challenge tells a machine caller where to get a token (RFC 9728 §5.1).
    if (!asksForEmbeddedSession(ctx) && !getAuthCookie(ctx, 'session')) {
      const organizationId = ctx.req.param('organizationId')?.toLowerCase();
      ctx.header('WWW-Authenticate', bearerChallenge(organizationId ? { type: 'api', organizationId } : null));
    }
    return userGuard(ctx, next);
  },
);
