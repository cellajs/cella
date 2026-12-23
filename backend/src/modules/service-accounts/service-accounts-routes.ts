// review:unreviewed

import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { orgGuard, stepUpFactorGuard, tenantGuard, userGuard } from '#/middlewares/guard';
import { singlePointsLimiter } from '#/middlewares/rate-limiter/limiters';
import {
  mockApiKeyResponse,
  mockCreatedApiKeyResponse,
  mockServiceAccountResponse,
  mockServiceAccountsPageResponse,
} from '#/modules/service-accounts/service-accounts-mocks';
import {
  apiKeyParamSchema,
  apiKeySchema,
  createApiKeyBodySchema,
  createdApiKeySchema,
  createServiceAccountBodySchema,
  createServiceAccountResponseSchema,
  serviceAccountListQuerySchema,
  serviceAccountParamSchema,
  serviceAccountSchema,
  updateServiceAccountBodySchema,
} from '#/modules/service-accounts/service-accounts-schema';
import { listPageSchema, organizationParamSchema, pageQuerySchema } from '#/schemas';

/** User-only: managing machine actors is a human act; each operation requires update permission on the organization. */
export const serviceAccountRoutes = createXRoutes(['service-accounts', 'cella'], {
  createServiceAccount: xRoute({
    method: 'post',
    path: '/',
    xGuard: [userGuard, tenantGuard, orgGuard, stepUpFactorGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Create service account',
    description:
      "Creates a service account bound to this organization with the specified role (capped at the caller's role), optionally issuing its first API key.",
    request: { params: organizationParamSchema, body: jsonBody(createServiceAccountBodySchema) },
    responses: {
      201: json('Service account created', createServiceAccountResponseSchema, {
        serviceAccount: mockServiceAccountResponse(),
        apiKey: mockCreatedApiKeyResponse(),
      }),
    },
  }),
  listServiceAccounts: xRoute({
    method: 'get',
    path: '/',
    xGuard: [userGuard, tenantGuard, orgGuard],
    summary: 'Get service accounts',
    description: 'Lists the service accounts of this organization.',
    request: { params: organizationParamSchema, query: serviceAccountListQuerySchema },
    responses: { 200: json('Service accounts', listPageSchema(serviceAccountSchema), mockServiceAccountsPageResponse()) },
  }),
  updateServiceAccount: xRoute({
    method: 'patch',
    path: '/{serviceAccountId}',
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Update service account',
    description:
      'Renames, disables, or re-enables a service account. Active accounts are disabled rather than deleted, and a pending LTI tool installation changes status only through approval or rejection.',
    request: { params: serviceAccountParamSchema, body: jsonBody(updateServiceAccountBodySchema) },
    responses: { 200: json('Service account updated', serviceAccountSchema), ...errors(409) },
  }),
  listApiKeys: xRoute({
    method: 'get',
    path: '/{serviceAccountId}/api-keys',
    xGuard: [userGuard, tenantGuard, orgGuard],
    summary: 'Get API keys',
    description: 'Lists the API keys of a service account. Secrets are never returned.',
    request: { params: serviceAccountParamSchema, query: pageQuerySchema },
    responses: { 200: json('API keys', listPageSchema(apiKeySchema), { results: [mockApiKeyResponse()], totalSize: 1 }) },
  }),
  createApiKey: xRoute({
    method: 'post',
    path: '/{serviceAccountId}/api-keys',
    xGuard: [userGuard, tenantGuard, orgGuard, stepUpFactorGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Create API key',
    description:
      'Issues an API key for a service account and returns the plaintext secret once. Passing `rollFrom` keeps the previous key valid during the overlap window; app and LTI tool service accounts authenticate via their registration and cannot issue API keys.',
    request: { params: serviceAccountParamSchema, body: jsonBody(createApiKeyBodySchema) },
    responses: { 201: json('API key created', createdApiKeySchema, mockCreatedApiKeyResponse()), ...errors(409) },
  }),
  revokeApiKey: xRoute({
    method: 'post',
    path: '/{serviceAccountId}/api-keys/{apiKeyId}/~revoke',
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Revoke API key',
    description: 'Revokes an API key across all processes within 10 seconds while preserving the record for auditing.',
    request: { params: apiKeyParamSchema },
    responses: { 200: json('API key revoked', apiKeySchema) },
  }),
});
