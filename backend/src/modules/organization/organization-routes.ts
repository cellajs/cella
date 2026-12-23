// review:unreviewed

import { z } from '@hono/zod-openapi';
import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { actorGuard, tenantGuard, userGuard } from '#/middlewares/guard';
import { bulkPointsLimiter, organizationSlugCheckLimiter, singlePointsLimiter } from '#/middlewares/rate-limiter/limiters';
import { slugAvailabilitySchema } from '#/modules/entities/entities-schema';
import {
  mockBatchOrganizationsResponse,
  mockOrganizationPublishResponse,
  mockOrganizationsPageResponse,
  mockUpdateOrganizationBody,
} from '#/modules/organization/organization-mocks';
import {
  organizationCheckSlugBodySchema,
  organizationCreateBodySchema,
  organizationListQuerySchema,
  organizationPublishResponseSchema,
  organizationSchema,
  organizationUpdateBodySchema,
  organizationWithMembershipSchema,
} from '#/modules/organization/organization-schema';
import { batchResponseSchema, idsBodySchema, includeQuerySchema, listPageSchema, tenantOnlyParamSchema, tenantOrgParamSchema } from '#/schemas';

export const organizationRoutes = createXRoutes(['organizations', 'cella', 'channel'], {
  batchCreateOrganizations: xRoute({
    method: 'post',
    path: '/~batch-create',
    xGuard: [userGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Create organization',
    description:
      "Creates an organization in a new tenant of its own, with the caller as its admin, up to the app's limit of tenants per user. The request body accepts one item; anonymous sessions cannot create organizations.",
    request: { body: jsonBody(organizationCreateBodySchema) },
    responses: {
      201: json('Organization created', batchResponseSchema(organizationWithMembershipSchema), mockBatchOrganizationsResponse()),
      ...errors(409),
    },
  }),
  checkOrganizationSlug: xRoute({
    method: 'post',
    path: '/~check-slug',
    xGuard: [userGuard],
    xRateLimiter: [organizationSlugCheckLimiter],
    summary: 'Check organization slug',
    description:
      'Checks whether a slug is available for a new or renamed organization. Organization slugs are unique across tenants: a slug any organization holds is unavailable.',
    request: { body: jsonBody(organizationCheckSlugBodySchema) },
    responses: { 200: json('Slug availability', slugAvailabilitySchema) },
  }),
  listOrganizations: xRoute({
    method: 'get',
    path: '/',
    xGuard: [userGuard],
    xAnonymous: true,
    summary: 'Get list of organizations',
    description:
      "Lists organizations across tenants (use `-` as the tenant ID to query all tenants). When `memberUserId` is provided, returns that user's organizations visible to the caller. `slug` narrows the list to the organization with that exact slug.",
    request: { query: organizationListQuerySchema },
    responses: { 200: json('Organizations', listPageSchema(organizationSchema), mockOrganizationsPageResponse()), ...errors(403) },
  }),
  getOrganization: xRoute({
    method: 'get',
    path: '/{organizationId}',
    xGuard: [actorGuard, tenantGuard],
    xScope: 'organization:read',
    summary: 'Get organization',
    description: 'Retrieves an organization within a tenant by ID. Scoped API keys and access tokens do not receive `counts`.',
    request: { params: tenantOrgParamSchema, query: z.object({ include: includeQuerySchema }) },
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
    responses: { 200: json('Organization updated', organizationSchema), ...errors(404, 409) },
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
