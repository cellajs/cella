// review status:unreviewed

import type { RequestContext } from '#/core/context';
import { xMiddleware } from '#/core/x-middleware';
import { challengeRefusal, setActorFromToken, unauthorized } from '#/middlewares/guard/machine-guard';
import { missingRouteParam, routeTarget } from '#/middlewares/guard/route-target';
import { bearerChallenge, type ResourceRef } from '#/modules/oauth-server/resources';
import { bearerJwtFrom } from '#/modules/oauth-server/verify-access-token';

const presentsProof = (ctx: RequestContext) =>
  !!ctx.req.header('authorization')?.toLowerCase().startsWith('bearer ') || !!ctx.req.header('x-api-key');

/**
 * Admits only the app's own access tokens; a request without a proof gets the RFC 9728 challenge.
 * No burst budget here: a tool call counts at the route it runs, and the endpoint's requests at `mcpRequestLimiter`.
 */
export const tokenGuard = xMiddleware(
  {
    functionName: 'tokenGuard',
    type: 'x-guard',
    errors: [401],
    security: [{ oauth2: [] }],
    provides: ['actor'],
    name: 'Access token',
    description: 'Works only with an access token. The request acts as the service account, or the user who gave consent, within the scopes granted.',
  },
  async (ctx, next) => {
    const target = routeTarget(ctx);
    if (!target.organizationId) throw missingRouteParam('organizationId');
    const ref: ResourceRef = { type: 'mcp', tenantId: target.tenantId, organizationId: target.organizationId };

    const jwt = bearerJwtFrom(ctx);
    if (!jwt && !presentsProof(ctx)) {
      ctx.header('WWW-Authenticate', bearerChallenge(ref));
      throw unauthorized('missing_token');
    }
    await challengeRefusal(ctx, ref, async () => {
      if (!jwt) throw unauthorized('access_token_required');
      await setActorFromToken(ctx, jwt, target);
    });
    await next();
  },
);
