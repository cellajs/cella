// review:unreviewed

import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { actorGuard, tenantGuard, userGuard } from '#/middlewares/guard';
import { bulkPointsLimiter, singlePointsLimiter } from '#/middlewares/rate-limiter/limiters';
import {
  mockBatchOrganizationsResponse,
  mockOrganizationPublishResponse,
  mockOrganizationsPageResponse,
  mockUpdateOrganizationBody,
} from '#/modules/organization/organization-mocks';
import {
  organizationCreateBodySchema,
  organizationListQuerySchema,
  organizationPublishResponseSchema,
  organizationSchema,
  organizationUpdateBodySchema,
  organizationWithMembershipSchema,
} from '#/modules/organization/organization-schema';
import {
  batchResponseSchema,
  idsBodySchema,
  listPageSchema,
  slugIncludeQuerySchema,
  tenantOnlyParamSchema,
  tenantOrgParamSchema,
  validIdOrSlugSchema,
} from '#/schemas';

export const organizationRoutes = createXRoutes(['organizations', 'cella', 'channel'], {
  batchCreateOrganizations: xRoute({
    method: 'post',
    path: '/~batch-create',
    xGuard: [userGuard, tenantGuard],
    xRateLimiter: [bulkPointsLimiter],
    summary: 'Create organization',
    description: 'Creates the single organization for a tenant. The request body accepts one item.',
    request: { params: tenantOnlyParamSchema, body: jsonBody(organizationCreateBodySchema) },
    responses: {
      201: json('Organization created', batchResponseSchema(organizationWithMembershipSchema), mockBatchOrganizationsResponse()),
      // Two creates of one tenant at once: the unique index on `organizations.tenant_id` refuses the second.
      ...errors(409),
    },
  }),
  listOrganizations: xRoute({
    method: 'get',
    path: '/',
    xGuard: [userGuard],
    xAnonymous: true,
    summary: 'Get list of organizations',
    description:
      "Lists organizations across tenants (use `-` as the tenant ID to query all tenants). When `memberUserId` is provided, returns that user's organizations visible to the caller.",
    request: { query: organizationListQuerySchema },
    responses: { 200: json('Organizations', listPageSchema(organizationSchema), mockOrganizationsPageResponse()), ...errors(403) },
  }),
  getOrganization: xRoute({
    method: 'get',
    path: '/{organizationId}',
    xGuard: [actorGuard, tenantGuard],
    xScope: 'organization:read',
    summary: 'Get organization',
    description:
      'Retrieves an organization within a tenant by ID, or by slug when `?slug=true` is passed. Scoped API keys and access tokens do not receive `counts`.',
    request: { params: tenantOrgParamSchema.extend({ organizationId: validIdOrSlugSchema }), query: slugIncludeQuerySchema },
    responses: { 200: json('Organization', organizationSchema), ...errors(404) },
  }),
  updateOrganization: xRoute({
    method: 'patch',
    path: '/{organizationId}',
    xGuard: [actorGuard, tenantGuard],
    xScope: 'organization:write',
    xRateLimiter: [singlePointsLimiter],
    summary: 'Update organization',
    description: 'Updates an organization within a tenant.',
    request: { params: tenantOrgParamSchema, body: jsonBody(organizationUpdateBodySchema, mockUpdateOrganizationBody()) },
    responses: { 200: json('Organization updated', organizationSchema), ...errors(404) },
  }),
  publishOrganization: xRoute({
    method: 'post',
    path: '/{organizationId}/~publish',
    xGuard: [userGuard, tenantGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Publish organization',
    description:
      'Publishes a draft organization and sends its draft invitations for all non-prepare roles. Idempotent: calling again on a published organization sends any remaining unsent invitations.',
    request: { params: tenantOrgParamSchema },
    responses: { 200: json('Organization published', organizationPublishResponseSchema, mockOrganizationPublishResponse()), ...errors(404) },
  }),
  batchDeleteOrganizations: xRoute({
    method: 'post',
    path: '/~batch-delete',
    xGuard: [userGuard, tenantGuard],
    xRateLimiter: [bulkPointsLimiter],
    summary: 'Delete organizations',
    description:
      'Deletes organizations by ID within a tenant by marking the tenant as deleted. Members lose access immediately, and all data is purged after the deleted-tenant retention period unless restored by a system admin.',
    request: { params: tenantOnlyParamSchema, body: jsonBody(idsBodySchema()) },
    responses: { 200: json('Success', batchResponseSchema()) },
  }),
});
