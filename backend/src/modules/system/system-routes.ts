// review status:unreviewed

import { z } from '@hono/zod-openapi';
import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { sysAdminGuard, userGuard } from '#/middlewares/guard';
import { bulkPointsLimiter, singlePointsLimiter, spamLimiter } from '#/middlewares/rate-limiter/limiters';
import { membershipBaseSchema } from '#/modules/memberships/memberships-schema';
import { mockInviteUsersResponse, mockSystemInvitationCountResponse } from '#/modules/system/system-mocks';
import {
  inviteUsersBodySchema,
  inviteUsersResponseSchema,
  sendNewsletterBodySchema,
  systemUserUpdateBodySchema,
} from '#/modules/system/system-schema';
import { userSchema } from '#/modules/user/user-schema';
import { batchResponseSchema, booleanTransformSchema, idsBodySchema, userIdParamSchema, validIdSchema } from '#/schemas';

export const systemRoutes = createXRoutes(['system', 'cella'], {
  inviteUsers: xRoute({
    method: 'post',
    path: '/users/~invite',
    xGuard: [userGuard, sysAdminGuard],
    xRateLimiter: [spamLimiter, bulkPointsLimiter],
    summary: 'Invite to system',
    description: 'Invites one or more users to the system via email. Can be used to onboard system level users or admins.',
    request: { body: jsonBody(inviteUsersBodySchema) },
    responses: { 200: json('Invitations are sent', inviteUsersResponseSchema, mockInviteUsersResponse()) },
  }),
  countSystemInvitations: xRoute({
    method: 'get',
    path: '/system/~count-invitations',
    xGuard: [userGuard, sysAdminGuard],
    summary: 'Count pending system invitations',
    description: 'Returns how many addresses hold an unexpired system invitation, one sent outside any organization.',
    responses: { 200: json('Pending invitations', z.object({ count: z.number().int() }), mockSystemInvitationCountResponse()) },
  }),
  batchDeleteUsers: xRoute({
    method: 'post',
    path: '/users/~batch-delete',
    xGuard: [userGuard, sysAdminGuard],
    xRateLimiter: [bulkPointsLimiter],
    summary: 'Delete users',
    description:
      "Deletes one or more users from the system based on a list of IDs. This also removes the user's memberships (cascade) and sets references to the user to null where applicable. An ID that names no user, the acting admin's own account, another system admin's or an organization's last admin comes back in `refusedIds`, and that account stays.",
    request: { body: jsonBody(idsBodySchema()) },
    responses: { 200: json('Success', batchResponseSchema()), ...errors(409) },
  }),
  updateUser: xRoute({
    method: 'patch',
    path: '/users/{userId}',
    xGuard: [userGuard, sysAdminGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Update user',
    description: 'Updates a user identified by ID.',
    request: { params: userIdParamSchema, body: jsonBody(systemUserUpdateBodySchema) },
    responses: { 200: json('User', userSchema), ...errors(404, 409) },
  }),
  sendNewsletter: xRoute({
    method: 'post',
    path: '/system/~send-newsletter',
    xGuard: [userGuard, sysAdminGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Newsletter to members',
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
      "Makes the caller a member of the organization at its most privileged role. A system admin then works in it as any member does, until they leave. A membership the caller holds at a lower role, or one a channel below brought along, is raised to that role; one that holds it already is answered unchanged. A new membership takes a seat of the tenant's member limit: a tenant without a free seat answers 403, and one that is suspended, deleted or expired answers 404.",
    request: { body: jsonBody(z.object({ organizationId: validIdSchema })) },
    responses: { 200: json('Membership', membershipBaseSchema), ...errors(404) },
  }),
});
