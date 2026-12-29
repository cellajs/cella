// review:unreviewed

import { appConfig } from 'shared';
import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { orgGuard, stepUpFactorGuard, sysAdminGuard, tenantGuard, userGuard } from '#/middlewares/guard';
import { singlePointsLimiter } from '#/middlewares/rate-limiter/limiters';
import { mockConnectionResponse, mockLtiConnectionResponse } from '#/modules/connections/connections-mocks';
import {
  connectionParamSchema,
  connectionSchema,
  createConnectionBodySchema,
  ltiConnectionParamSchema,
  ltiConnectionSchema,
  updateConnectionBodySchema,
  updateLtiConnectionBodySchema,
} from '#/modules/connections/connections-schema';
import { listPageSchema, organizationParamSchema, pageQuerySchema, tenantParamSchema } from '#/schemas';
import { issuedUrlSchema } from '#/schemas/common-schemas';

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

/** An organization's LTI connections, for a user who may update the organization. */
export const ltiConnectionRoutes = createXRoutes(['connections', 'cella'], {
  listLtiConnections: xRoute({
    method: 'get',
    path: '/',
    xEnabledBy: { authMethod: 'lti' },
    xGuard: [userGuard, tenantGuard, orgGuard],
    summary: 'Get LTI connections',
    description:
      "Lists LTI platforms registered for the organization's tenant, each with its number of LTI contexts and any issue that stops it from listing members. Requires permission to update the organization.",
    request: { params: organizationParamSchema, query: pageQuerySchema },
    responses: { 200: json('LTI connections', listPageSchema(ltiConnectionSchema), { results: [mockLtiConnectionResponse()], totalSize: 1 }) },
  }),
  createLtiRegistrationLink: xRoute({
    method: 'post',
    path: '/~create-registration-link',
    xEnabledBy: { authMethod: 'lti' },
    xGuard: [userGuard, tenantGuard, orgGuard, stepUpFactorGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Create LTI registration link',
    description:
      "Creates a single-use Dynamic Registration link for registering an LTI platform connection under the organization's tenant, to paste into the platform's registration form. The raw link is returned once and stored only as a hash; the first party to open it completes registration. Requires permission to update the organization.",
    request: { params: organizationParamSchema },
    responses: {
      200: json('Registration link', issuedUrlSchema, {
        url: `${appConfig.apiAuthUrl}/lti/register?link=example-registration-link`,
        expiresAt: '2026-11-18T13:00:00.000Z',
      }),
    },
  }),
  updateLtiConnection: xRoute({
    method: 'patch',
    path: '/{ltiConnectionId}',
    xEnabledBy: { authMethod: 'lti' },
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Update LTI connection',
    description:
      'Disables or re-enables an LTI connection. While it is disabled, launches from that platform and the sessions they started are rejected, and no members are imported; its contexts, user identities, and memberships are preserved. Re-enabling requires a recent second factor. Requires permission to update the organization.',
    request: { params: ltiConnectionParamSchema, body: jsonBody(updateLtiConnectionBodySchema) },
    responses: { 200: json('LTI connection updated', ltiConnectionSchema) },
  }),
  deleteLtiConnection: xRoute({
    method: 'delete',
    path: '/{ltiConnectionId}',
    xEnabledBy: { authMethod: 'lti' },
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Delete LTI connection',
    description:
      'Deletes an LTI connection, blocking future launches from that platform and ending all active sessions started by its launches. Existing user identities and memberships are preserved.',
    request: { params: ltiConnectionParamSchema },
    responses: { 204: { description: 'Connection deleted' } },
  }),
});
