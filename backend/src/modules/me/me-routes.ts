// review:unreviewed

import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { stepUpGuard, userGuard } from '#/middlewares/guard';
import { singlePointsLimiter, uploadTokenLimiter } from '#/middlewares/rate-limiter/limiters';
import { mockAuthorizedApp, mockInvitationsPageResponse } from '#/modules/me/me-mocks';
import {
  authorizedAppParamSchema,
  authorizedAppSchema,
  mePendingInvitationSchema,
  meSchema,
  myInvitationParamSchema,
  updateMeBodySchema,
  uploadTokenQuerySchema,
  uploadTokenSchema,
} from '#/modules/me/me-schema';
import { membershipBaseSchema } from '#/modules/memberships/memberships-schema';
import { userSchema } from '#/modules/user/user-schema';
import { channelRefSchema, listPageSchema, pageQuerySchema } from '#/schemas';
import { channelBaseSchema } from '#/schemas/entity-base';

export const meRoutes = createXRoutes(['me', 'cella'], {
  getMe: xRoute({
    method: 'get',
    path: '/',
    xGuard: [userGuard],
    xAnonymous: true,
    summary: 'Get self',
    description: 'Returns the current user.',
    responses: { 200: json('User', meSchema) },
  }),
  listMyInvitations: xRoute({
    method: 'get',
    path: '/invitations',
    xGuard: [userGuard],
    xAnonymous: true,
    summary: 'Get list of invitations',
    description:
      'Returns pending invitations for the current user along with each target channel. Invitations whose sender no longer has permission to invite are deleted and omitted.',
    request: { query: pageQuerySchema },
    responses: { 200: json('Pending invitations', listPageSchema(mePendingInvitationSchema), mockInvitationsPageResponse()) },
  }),
  acceptInvitation: xRoute({
    method: 'post',
    path: '/invitations/{invitationId}/~accept',
    xGuard: [userGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Accept membership invitation',
    description:
      "Adds the current user to the invited channel (or leaves an existing membership unchanged) and returns the invitation's organization.",
    request: { params: myInvitationParamSchema },
    responses: { 200: json("Invitation's organization", channelBaseSchema), ...errors(404, 409) },
  }),
  declineInvitation: xRoute({
    method: 'post',
    path: '/invitations/{invitationId}/~decline',
    xGuard: [userGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Decline membership invitation',
    description: "Declines the invitation, invalidating its email link, and returns the invitation's organization.",
    request: { params: myInvitationParamSchema },
    responses: { 200: json("Invitation's organization", channelBaseSchema), ...errors(404, 409) },
  }),
  updateMe: xRoute({
    method: 'patch',
    path: '/',
    xGuard: [userGuard],
    xAnonymous: true,
    xRateLimiter: [singlePointsLimiter],
    summary: 'Update self',
    description: 'Updates the current user.',
    request: { body: jsonBody(updateMeBodySchema) },
    responses: { 200: json('User', userSchema), ...errors(403, 409) },
  }),
  deleteMe: xRoute({
    method: 'delete',
    path: '/',
    xGuard: [userGuard, stepUpGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Delete self',
    description:
      'Deletes the current user, cascades membership removal, and nulls out remaining user references. Rejected while the user is the last admin of any organization; assign another admin or delete the organization first. Requires step-up authentication.',
    responses: { 204: { description: 'User deleted' }, ...errors(409) },
  }),
  leaveMembership: xRoute({
    method: 'post',
    path: '/memberships/~leave',
    xGuard: [userGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Leave channel',
    description: 'Removes the current user from a channel entity they are a member of.',
    request: { body: jsonBody(channelRefSchema) },
    responses: { 204: { description: 'Membership left' }, ...errors(404, 409) },
  }),
  getUploadToken: xRoute({
    method: 'get',
    path: '/upload-token',
    xGuard: [userGuard],
    xEnabledBy: { feature: 'uploads' },
    xAnonymous: true,
    xRateLimiter: [uploadTokenLimiter],
    summary: 'Get upload token',
    description:
      "Generates an upload token for the current user and optional organization. The upload template selects the bucket (avatars, covers, and newsletter images are public; attachments are private). Attachment tokens require attachment create permission in the organization and are rejected if the tenant's attachment quota is reached; newsletter image tokens require system admin access.",
    request: { query: uploadTokenQuerySchema },
    responses: {
      200: json(
        'Upload token\n\nThe storage prefix includes the organization (when provided) and user; newsletter images use the system prefix.',
        uploadTokenSchema,
      ),
      ...errors(403),
    },
  }),
  listMyMemberships: xRoute({
    method: 'get',
    path: '/memberships',
    xGuard: [userGuard],
    xAnonymous: true,
    summary: 'Get my memberships',
    description: "Returns the current user's memberships across all channel entities in tenants accessible to this session.",
    request: { query: pageQuerySchema },
    responses: { 200: json('User memberships', listPageSchema(membershipBaseSchema)) },
  }),
  listAuthorizedApps: xRoute({
    method: 'get',
    path: '/authorized-apps',
    xGuard: [userGuard],
    xAnonymous: true,
    summary: 'Get authorized apps',
    description: 'Lists OAuth clients the current user has authorized (such as MCP clients and registered apps) along with their granted scopes.',
    request: { query: pageQuerySchema },
    responses: { 200: json('Authorized apps', listPageSchema(authorizedAppSchema), { results: [mockAuthorizedApp()], totalSize: 1 }) },
  }),
  deleteAuthorizedApp: xRoute({
    method: 'delete',
    path: '/authorized-apps/{authorizedAppId}',
    xGuard: [userGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Revoke authorized app',
    description: 'Revokes an authorized app consent and deletes all tokens issued under it.',
    request: { params: authorizedAppParamSchema },
    responses: { 204: { description: 'Consent revoked' }, ...errors(404) },
  }),
});
