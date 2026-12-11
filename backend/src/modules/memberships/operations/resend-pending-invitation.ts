// review status:unreviewed

import type { OrgContext, UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { findInvitationInOrg } from '#/modules/memberships/invitations-queries';
import { emailWithinCaps } from '#/modules/memberships/operations/email-invitations';
import { requireTenantInvites } from '#/modules/tenants/tenant-restrictions';
import { requireMemberManagement } from '#/permissions/role-assignment';

/**
 * Resends an invitation's email. Held and pending ones answer 204 alike; a missing, foreign or declined row is 404.
 * @throws AppError 403 `restrict_by_tenant_kind` in a tenant whose kind invites no one.
 * @throws AppError 429 `invitation_limit_reached` past the tenant's daily emails, from {@link emailWithinCaps}.
 */
export async function resendPendingInvitationOp(ctx: UserContext & OrgContext, id: string) {
  const invitation = await findInvitationInOrg(ctx, { id });
  if (!invitation || invitation.status === 'declined') throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'invitation' } });

  // After the check, the link and email go out in their own transaction, whose read waits for a change in flight.
  await requireMemberManagement(ctx, { channelId: invitation.channelId, channelType: invitation.channelType }, [invitation.role], 'update');
  requireTenantInvites(ctx.var.tenant);

  // The channel's publish sends a held invitation; an earlier resend would let the invitee into the draft.
  if (invitation.status === 'held') return;

  await emailWithinCaps(ctx, { invitations: [invitation], organization: ctx.var.organization, by: ctx.var.user.id });
}
