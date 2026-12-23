// review:unreviewed

import { createXRoutes, json, xRoute } from '#/core/x-routes';
import { publicGuard } from '#/middlewares/guard';
import { protectedResourceSchema } from '#/modules/oauth-server/oauth-server-schema';
import { organizationParamSchema } from '#/schemas';

export const oauthServerRoutes = createXRoutes(['oauth-server', 'cella'], {
  getApiProtectedResourceMetadata: xRoute({
    method: 'get',
    path: '/.well-known/oauth-protected-resource',
    xEnabledBy: { service: 'oauth' },
    xGuard: [publicGuard],
    summary: 'Protected resource metadata (API)',
    description:
      "Returns RFC 9728 metadata for this organization's API resource, including its resource identifier, authorization server, and supported scopes.",
    request: { params: organizationParamSchema },
    responses: { 200: json('Protected resource metadata', protectedResourceSchema) },
  }),
});
