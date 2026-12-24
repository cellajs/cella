// review:unreviewed

import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { orgGuard, tenantGuard, userGuard } from '#/middlewares/guard';
import { bulkPointsLimiter, singlePointsLimiter, spamLimiter } from '#/middlewares/rate-limiter/limiters';
import {
  mockChannelInvitationsPageResponse,
  mockMembershipCheckResponse,
  mockMembershipInviteResponse,
  mockMembershipResponse,
  mockMembersPageResponse,
} from '#/modules/memberships/memberships-mocks';
import {
  invitationListQuerySchema,
  invitationParamSchema,
  invitationSchema,
  memberListQuerySchema,
  membershipCheckBodySchema,
  membershipCheckResponseSchema,
  membershipCreateBodySchema,
  membershipInviteResponseSchema,
  membershipParamSchema,
  membershipUpdateBodySchema,
  updatedMembershipSchema,
} from '#/modules/memberships/memberships-schema';
import { memberSchema } from '#/modules/user/user-schema';
import { batchResponseSchema, channelRefSchema, idsBodySchema, listPageSchema, organizationParamSchema } from '#/schemas';

export const membershipRoutes = createXRoutes(['memberships', 'cella'], {
  inviteMembers: xRoute({
    method: 'post',
    path: '/members/~invite',
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [spamLimiter, bulkPointsLimiter],
    summary: 'Invite members',
    description:
      'Invites emails to a channel with per-address outcomes. Unassignable existing invite roles return in `rejectedEmails`; declined addresses are held for `retention.declinedInvitationHoldDays`. Capped at one email per address daily and `invitationEmailsPerDay` per tenant (429, no changes); admin roles require step-up authentication, and muted/hidden/order apply only to the caller.',
    request: { params: organizationParamSchema, query: channelRefSchema, body: jsonBody(membershipCreateBodySchema) },
    responses: { 200: json('Invitation outcomes per email', membershipInviteResponseSchema, mockMembershipInviteResponse()), ...errors(409) },
  }),
  checkMemberInvite: xRoute({
    method: 'post',
    path: '/members/~check-invite',
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Check emails before inviting',
    description:
      'Previews the invite outcome for each email using members and channel invitations visible to the caller, without making changes or sending emails. Requires update permission on the channel.',
    request: { params: organizationParamSchema, query: channelRefSchema, body: jsonBody(membershipCheckBodySchema) },
    responses: {
      200: json(
        'Invite outcomes\n\nOne outcome per email, based on members and invitations visible to the caller.',
        membershipCheckResponseSchema,
        mockMembershipCheckResponse(),
      ),
    },
  }),
  batchDeleteMembers: xRoute({
    method: 'post',
    path: '/members/~batch-delete',
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [bulkPointsLimiter],
    summary: 'Remove members',
    description:
      'Removes one or more members from a channel entity by user ID without deleting the user accounts. User IDs without a membership in the channel are returned in `rejectedIds`.',
    request: { params: organizationParamSchema, query: channelRefSchema, body: jsonBody(idsBodySchema()) },
    responses: { 200: json('Success', batchResponseSchema()), ...errors(409) },
  }),
  updateMembership: xRoute({
    method: 'patch',
    path: '/memberships/{membershipId}',
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Update membership',
    description:
      "Updates a membership's role or self-only display fields (muted, hidden, display order; at least one field required). Display fields are returned only on the caller's own membership, with default ordering moving hidden rows to the top of hidden and shown rows to the bottom of active. Role changes or editing another member require channel update permission; admin roles require step-up authentication.",
    request: { params: membershipParamSchema, body: jsonBody(membershipUpdateBodySchema) },
    responses: { 200: json('Membership updated', updatedMembershipSchema, mockMembershipResponse()), ...errors(409) },
  }),
  listMembers: xRoute({
    method: 'get',
    path: '/members',
    xGuard: [userGuard, tenantGuard, orgGuard],
    summary: 'Get list of members',
    description:
      "Lists members of a channel entity with their membership data for callers permitted to view the channel's users. Pass `?include=counts` for per-member counts and `?include=mfa` for `mfaRequired` (returned only to organization admins).",
    request: { params: organizationParamSchema, query: memberListQuerySchema },
    responses: { 200: json('Members', listPageSchema(memberSchema), mockMembersPageResponse()) },
  }),
  listInvitations: xRoute({
    method: 'get',
    path: '/invitations',
    xGuard: [userGuard, tenantGuard, orgGuard],
    summary: 'Get list of invitations',
    description:
      'Lists draft and pending invitations for a channel entity (including archived channels). Requires channel update permission and permission to read its users. Each row includes the target email, role, and inviter identically regardless of whether an account exists for that email.',
    request: { params: organizationParamSchema, query: invitationListQuerySchema },
    responses: { 200: json('Invitations', listPageSchema(invitationSchema), mockChannelInvitationsPageResponse()) },
  }),
  resendInvitation: xRoute({
    method: 'post',
    path: '/invitations/{invitationId}/~resend',
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [spamLimiter, singlePointsLimiter],
    summary: 'Resend pending invitation',
    description:
      "Resends the email for a pending invitation by ID, issuing a fresh token when applicable (draft invitations wait until the channel is published). Skips sending if the tenant already emailed that address today, returning 204 for any pending invitation and 429 past the tenant's daily limit. Requires channel update permission and permission to assign the invitation's role; invitees with expired tokens should use the public auth resend endpoint.",
    request: { params: invitationParamSchema },
    responses: { 204: { description: 'Invitation resent' } },
  }),
  deleteInvitation: xRoute({
    method: 'delete',
    path: '/invitations/{invitationId}',
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Withdraw pending invitation',
    description:
      "Withdraws a pending invitation by ID and invalidates its links to free the seat. Declined invitations cannot be withdrawn. Requires channel update permission and permission to assign the invitation's role.",
    request: { params: invitationParamSchema },
    responses: { 204: { description: 'Invitation withdrawn' } },
  }),
});
