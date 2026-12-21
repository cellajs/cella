// review:unreviewed

import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { publicGuard, sysAdminGuard, userGuard } from '#/middlewares/guard';
import { demoLimiter, singlePointsLimiter } from '#/middlewares/rate-limiter/limiters';
import { requireNoBot } from '#/middlewares/require-no-bot';
import { mockTenantResponse, mockTenantsPageResponse } from '#/modules/tenants/tenants-mocks';
import { tenantListQuerySchema, tenantSchema, updateTenantBodySchema } from '#/modules/tenants/tenants-schema';
import { listPageSchema, tenantOnlyParamSchema } from '#/schemas';

const tenantRoutes = createXRoutes(['tenants', 'cella'], {
  listTenants: xRoute({
    method: 'get',
    path: '/',
    xGuard: [userGuard, sysAdminGuard],
    summary: 'Get list of tenants',
    description: 'Returns a paginated list of tenants filtered by default or specified kinds. Requires system admin access.',
    request: { query: tenantListQuerySchema },
    responses: { 200: json('Tenants list', listPageSchema(tenantSchema), mockTenantsPageResponse()) },
  }),

  createTenant: xRoute({
    method: 'post',
    path: '/',
    xGuard: [userGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Create tenant',
    description:
      'Creates a tenant (workspace) for the authenticated user up to the app limit, reusing any empty tenant left by a prior failed attempt. The tenant takes its name from its organization; anonymous sessions cannot create tenants.',
    responses: { 201: json('Created tenant', tenantSchema) },
  }),

  updateTenant: xRoute({
    method: 'patch',
    path: '/{tenantId}',
    xGuard: [userGuard, sysAdminGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Update tenant',
    description: "Updates a tenant by ID. Requires system admin access; a tenant's kind cannot be changed after creation.",
    request: { params: tenantOnlyParamSchema, body: jsonBody(updateTenantBodySchema) },
    responses: { 200: json('Updated tenant', tenantSchema), ...errors(404) },
  }),
});

const demoRoutes = createXRoutes(['tenants', 'cella'], {
  createDemo: xRoute({
    method: 'post',
    path: '/',
    xGuard: [publicGuard],
    xRateLimiter: [demoLimiter],
    xEnabledBy: { feature: 'demos' },
    middleware: requireNoBot,
    summary: 'Create demo',
    description:
      'Provisions a temporary demo session with a seeded `demo` tenant and organization, returning an existing active demo for the browser or creating a new one if expired. Demo data and accounts are removed after the demo period. Demo sessions cannot send invitations, create tenants, add sign-in methods, or grant persistent access.',
    responses: {
      201: json('Demo created', tenantSchema, mockTenantResponse('tenant:demo')),
      200: json('Existing demo', tenantSchema, mockTenantResponse('tenant:demo')),
      ...errors(409),
    },
  }),
});

export { demoRoutes, tenantRoutes };
