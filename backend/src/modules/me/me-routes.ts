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
      'Returns the pending invitations of the signed-in user, each with its channel. One whose sender may no longer send it is deleted and left out.',
    request: { query: pageQuerySchema },
    responses: { 200: json('Invitations pending', listPageSchema(mePendingInvitationSchema), mockInvitationsPageResponse()) },
  }),
  acceptInvitation: xRoute({
    method: 'post',
    path: '/invitations/{invitationId}/~accept',
    xGuard: [userGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Accept membership invitation',
    description:
      "Makes the caller a member of the invited channel, or leaves a membership they hold as it is. Returns the invitation's organization.",
    request: { params: myInvitationParamSchema },
    responses: { 200: json("The invitation's organization", channelBaseSchema), ...errors(404, 409) },
  }),
  declineInvitation: xRoute({
    method: 'post',
    path: '/invitations/{invitationId}/~decline',
    xGuard: [userGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Decline membership invitation',
    description: "Declines the invitation, and its emailed link stops working. Returns the invitation's organization.",
    request: { params: myInvitationParamSchema },
    responses: { 200: json("The invitation's organization", channelBaseSchema), ...errors(404, 409) },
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
    responses: { 200: json('User', userSchema), ...errors(409) },
  }),
  deleteMe: xRoute({
    method: 'delete',
    path: '/',
    xGuard: [userGuard, stepUpGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Delete self',
    description:
      "Deletes the current user. This also removes the user's memberships (cascade) and sets references to the user to null where applicable. No organization goes along: while the user is an organization's last admin the delete is refused, until another member is its admin or the organization is deleted.",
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
      "Generates and returns an upload token for uploading files or images, for the current user and organization. The upload template decides the bucket: avatars, covers and newsletter images are public, attachments private. An attachment token needs an organization the user may create attachments in, and is refused at its tenant's attachment quota before any file is stored. Only a system admin gets a newsletter image token.",
    request: { query: uploadTokenQuerySchema },
    responses: {
      200: json(
        'Upload token\n\nIts storage prefix names the organization, when given, and the user; a newsletter image goes under the system prefix.',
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
    description: 'Returns the memberships of the current user across all channel entities, in the tenants that serve this sign-in now.',
    request: { query: pageQuerySchema },
    responses: { 200: json('User memberships', listPageSchema(membershipBaseSchema)) },
  }),
  listAuthorizedApps: xRoute({
    method: 'get',
    path: '/authorized-apps',
    xGuard: [userGuard],
    xAnonymous: true,
    summary: 'Get authorized apps',
    description: 'Lists the OAuth clients the user consented to (MCP clients, registered apps) with their scopes.',
    request: { query: pageQuerySchema },
    responses: { 200: json('Authorized apps', listPageSchema(authorizedAppSchema), { results: [mockAuthorizedApp()], totalSize: 1 }) },
  }),
  deleteAuthorizedApp: xRoute({
    method: 'delete',
    path: '/authorized-apps/{authorizedAppId}',
    xGuard: [userGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Revoke authorized app',
    description: 'Revokes a consent and deletes every token issued under it.',
    request: { params: authorizedAppParamSchema },
    responses: { 204: { description: 'Consent revoked' }, ...errors(404) },
  }),
});
