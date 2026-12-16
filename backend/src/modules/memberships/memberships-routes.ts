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
import { batchResponseSchema, channelRefSchema, idsBodySchema, listPageSchema, tenantOrgParamSchema } from '#/schemas';

export const membershipRoutes = createXRoutes(['memberships', 'cella'], {
  inviteMembers: xRoute({
    method: 'post',
    path: '/members/~invite',
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [spamLimiter, bulkPointsLimiter],
    summary: 'Invite members',
    description:
      "Invites addresses to a channel entity such as an organization and says per address what happened: a new invitation, the earlier one sent again at the role this invite names, with the caller as its sender, an organization member added at once, or a declined invitation or a member left out. An invitation the channel holds at a role the caller may not hand out is not sent again: its address comes back in `refusedEmails`. A declined invitation keeps its address from being invited again until the sweep removes it, `retention.declinedInvitationHoldDays` after the decline. A tenant emails an address at most once a day: an address it emailed within the day gets no email and no new link, and the link it holds keeps working. Past the tenant's daily invitation emails (`invitationEmailsPerDay`) the request answers 429 and changes nothing. A created membership carries muted, hidden and display order only when it is the caller's own. A role that administers asks for a step-up.",
    request: { params: tenantOrgParamSchema, query: channelRefSchema, body: jsonBody(membershipCreateBodySchema) },
    responses: { 200: json('What happened to each address', membershipInviteResponseSchema, mockMembershipInviteResponse()), ...errors(409) },
  }),
  checkMemberInvite: xRoute({
    method: 'post',
    path: '/members/~check-invite',
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Check addresses before inviting',
    description:
      "Says per address what an invite would do, from what the caller already sees: members by their listed address and the channel's own invitations. Writes and sends nothing. Requires update permission on the channel.",
    request: { params: tenantOrgParamSchema, query: channelRefSchema, body: jsonBody(membershipCheckBodySchema) },
    responses: {
      200: json(
        'Invite outcomes\n\nOne outcome per address, judged from the members and invitations the caller can see.',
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
      'Deletes the memberships of one or more members of a channel entity, named by their user IDs; the users themselves stay. An ID without a membership in the channel comes back in `refusedIds`.',
    request: { params: tenantOrgParamSchema, query: channelRefSchema, body: jsonBody(idsBodySchema()) },
    responses: { 200: json('Success', batchResponseSchema()), ...errors(409) },
  }),
  updateMembership: xRoute({
    method: 'patch',
    path: '/memberships/{membershipId}',
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Update membership',
    description:
      "Updates a membership: its role, or the muted, hidden or display order status. Send at least one field. Muted, hidden and display order are set by the member only, and the response carries them only on the caller's own membership. A hide that sends no display order moves the row to the top of the hidden rows, a show to the bottom of the active ones. A role change, and any change to another member's membership, requires update permission on the channel. A role that administers asks for a step-up.",
    request: { params: membershipParamSchema, body: jsonBody(membershipUpdateBodySchema) },
    responses: { 200: json('Membership updated', updatedMembershipSchema, mockMembershipResponse()), ...errors(409) },
  }),
  listMembers: xRoute({
    method: 'get',
    path: '/members',
    xGuard: [userGuard, tenantGuard, orgGuard],
    summary: 'Get list of members',
    description:
      "Retrieves members (users) of a channel entity by ID, including their associated membership data, for a caller whose roles read the channel's people. Pass ?include=counts for per-member counts, and ?include=mfa for `mfaRequired`, which only admins of the organization receive.",
    request: { params: tenantOrgParamSchema, query: memberListQuerySchema },
    responses: { 200: json('Members', listPageSchema(memberSchema), mockMembersPageResponse()) },
  }),
  listInvitations: xRoute({
    method: 'get',
    path: '/invitations',
    xGuard: [userGuard, tenantGuard, orgGuard],
    summary: 'Get list of invitations',
    description:
      'Returns the held and pending invitations of a channel entity, identified by ID, to a user who may update it and whose roles read its people, as inviting requires; an archived channel still lists them. Each row names the address it went to, its role and its inviter, and looks the same whether an account holds the address or not.',
    request: { params: tenantOrgParamSchema, query: invitationListQuerySchema },
    responses: { 200: json('Invitations', listPageSchema(invitationSchema), mockChannelInvitationsPageResponse()) },
  }),
  resendInvitation: xRoute({
    method: 'post',
    path: '/invitations/{invitationId}/~resend',
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [spamLimiter, singlePointsLimiter],
    summary: 'Resend pending invitation',
    description:
      "Re-sends the invitation email for a pending invitation, named by its own id; an invitation holding a token gets a fresh one, and one held in a draft channel waits for its publish. An address the tenant emailed within the day gets nothing, and the link it holds keeps working. Answers 204 alike for every pending invitation, and 429 past the tenant's daily invitation emails. Requires what sending it requires: update permission on the invited channel and the right to hand out its role; the public auth resend endpoint stays for invitees holding an expired token.",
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
      "Withdraws a pending invitation, named by its own id, with its links, so its seat frees. A declined invitation is the invitee's answer and is not withdrawn. Requires what sending it requires: update permission on the invited channel and the right to hand out its role.",
    request: { params: invitationParamSchema },
    responses: { 204: { description: 'Invitation withdrawn' } },
  }),
});
