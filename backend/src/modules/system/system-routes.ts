// review:unreviewed

import { z } from '@hono/zod-openapi';
import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { sysAdminGuard, userGuard } from '#/middlewares/guard';
import { bulkPointsLimiter, singlePointsLimiter } from '#/middlewares/rate-limiter/limiters';
import { membershipBaseSchema } from '#/modules/memberships/memberships-schema';
import { sendNewsletterBodySchema, systemUserUpdateBodySchema } from '#/modules/system/system-schema';
import { userSchema } from '#/modules/user/user-schema';
import { batchRejectionsSchema, booleanTransformSchema, idsBodySchema, userIdParamSchema, validIdSchema } from '#/schemas';

export const systemRoutes = createXRoutes(['system', 'cella'], {
  batchDeleteUsers: xRoute({
    method: 'post',
    path: '/users/~batch-delete',
    xGuard: [userGuard, sysAdminGuard],
    xRateLimiter: [bulkPointsLimiter],
    summary: 'Delete users',
    description:
      "Deletes one or more users by ID, cascading membership removal and nulling out remaining references. Non-existent IDs, the acting admin, other system admins, and any organization's last admin are left untouched and returned in `rejectedIds`.",
    request: { body: jsonBody(idsBodySchema()) },
    responses: { 200: json('Success', batchRejectionsSchema), ...errors(409) },
  }),
  updateUser: xRoute({
    method: 'patch',
    path: '/users/{userId}',
    xGuard: [userGuard, sysAdminGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Update user',
    description: 'Updates a user by ID.',
    request: { params: userIdParamSchema, body: jsonBody(systemUserUpdateBodySchema) },
    responses: { 200: json('User', userSchema), ...errors(404, 409) },
  }),
  sendNewsletter: xRoute({
    method: 'post',
    path: '/system/~send-newsletter',
    xGuard: [userGuard, sysAdminGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Send newsletter to members',
    description: 'Sends a newsletter to members of one or more specified organizations.',
    request: { query: z.object({ toSelf: booleanTransformSchema }), body: jsonBody(sendNewsletterBodySchema) },
    responses: { 204: { description: 'Newsletter sent' } },
  }),
  joinOrganization: xRoute({
    method: 'post',
    path: '/system/~join-organization',
    xGuard: [userGuard, sysAdminGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Join organization',
    description:
      'Adds the calling system admin to an organization at its highest role (upgrading any lower existing membership, or returning an existing top-role membership unchanged). New memberships consume a tenant seat; returns 403 if no seat is available and 404 if the tenant is suspended, deleted, or expired.',
    request: { body: jsonBody(z.object({ organizationId: validIdSchema })) },
    responses: { 200: json('Membership', membershipBaseSchema), ...errors(404) },
  }),
});
