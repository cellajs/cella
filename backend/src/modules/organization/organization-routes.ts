// review status:unreviewed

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
    description: 'Creates the organization of a tenant, which holds one: the body takes one item.',
    request: { params: tenantOnlyParamSchema, body: jsonBody(organizationCreateBodySchema) },
    responses: {
      201: json('Organization was created', batchResponseSchema(organizationWithMembershipSchema), mockBatchOrganizationsResponse()),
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
      "Returns a list of organizations across tenants: the `-` tenant reads every tenant. With `memberUserId` it lists that user's organizations where the caller sees them.",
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
      'Retrieves an organization by ID within a tenant. Pass ?slug=true to resolve by slug instead. A scoped API key or access token gets no `counts`.',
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
    responses: { 200: json('Organization was updated', organizationSchema), ...errors(404) },
  }),
  publishOrganization: xRoute({
    method: 'post',
    path: '/{organizationId}/~publish',
    xGuard: [userGuard, tenantGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Publish organization',
    description:
      'Publishes a draft organization, then sends the invitations it held for every role except its prepare roles. Safe to repeat: on a published organization it sends invitations an earlier call left waiting.',
    request: { params: tenantOrgParamSchema },
    responses: { 200: json('Organization was published', organizationPublishResponseSchema, mockOrganizationPublishResponse()), ...errors(404) },
  }),
  batchDeleteOrganizations: xRoute({
    method: 'post',
    path: '/~batch-delete',
    xGuard: [userGuard, tenantGuard],
    xRateLimiter: [bulkPointsLimiter],
    summary: 'Delete organizations',
    description:
      'Deletes organizations by ID within a tenant. Deleting marks the tenant deleted: members lose access at once, and the organization with everything in it is removed after the deleted-tenant period; until then a system admin can restore it.',
    request: { params: tenantOnlyParamSchema, body: jsonBody(idsBodySchema()) },
    responses: { 200: json('Success', batchResponseSchema()) },
  }),
});
