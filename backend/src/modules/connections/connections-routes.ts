// review:unreviewed

import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { sysAdminGuard, userGuard } from '#/middlewares/guard';
import { singlePointsLimiter } from '#/middlewares/rate-limiter/limiters';
import { mockConnectionResponse } from '#/modules/connections/connections-mocks';
import {
  connectionParamSchema,
  connectionSchema,
  createConnectionBodySchema,
  updateConnectionBodySchema,
} from '#/modules/connections/connections-schema';
import { listPageSchema, pageQuerySchema, tenantParamSchema } from '#/schemas';

export const connectionRoutes = createXRoutes(['connections', 'cella'], {
  listConnections: xRoute({
    method: 'get',
    path: '/',
    xEnabledBy: { authMethod: 'sso' },
    xGuard: [userGuard, sysAdminGuard],
    summary: 'Get connections',
    description: "Returns the tenant's SSO federation connections for institutions signing in to its organization. Requires system admin access.",
    request: { params: tenantParamSchema, query: pageQuerySchema },
    responses: {
      200: json('Connections', listPageSchema(connectionSchema), { results: [mockConnectionResponse()], totalSize: 1 }),
      ...errors(404),
    },
  }),
  createConnection: xRoute({
    method: 'post',
    path: '/',
    xEnabledBy: { authMethod: 'sso' },
    xGuard: [userGuard, sysAdminGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Create connection',
    description:
      'Creates an SSO federation connection for a tenant with its federation, domains, and IdP entity IDs. Starts in `pending` status until activated at the federation; each tenant allows one SSO connection and each domain belongs to at most one connection.',
    request: { params: tenantParamSchema, body: jsonBody(createConnectionBodySchema) },
    responses: { 201: json('Created connection', connectionSchema), ...errors(404, 409) },
  }),
  updateConnection: xRoute({
    method: 'patch',
    path: '/{connectionId}',
    xEnabledBy: { authMethod: 'sso' },
    xGuard: [userGuard, sysAdminGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Update connection',
    description:
      'Updates the name, domains, IdP entity IDs, status, or provisioning settings of an existing connection; the federation cannot be changed.',
    request: { params: connectionParamSchema, body: jsonBody(updateConnectionBodySchema) },
    responses: { 200: json('Updated connection', connectionSchema), ...errors(404, 409) },
  }),
  deleteConnection: xRoute({
    method: 'delete',
    path: '/{connectionId}',
    xEnabledBy: { authMethod: 'sso' },
    xGuard: [userGuard, sysAdminGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Delete connection',
    description:
      'Deletes an SSO federation connection with the institution identities that came through it, and revokes all active sessions it started. Memberships are preserved.',
    request: { params: connectionParamSchema },
    responses: { 204: { description: 'Connection deleted' }, ...errors(404) },
  }),
});
