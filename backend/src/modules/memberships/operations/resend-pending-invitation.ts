import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { findInvitationInOrg } from '#/modules/memberships/invitations-queries';
import { mailWithinCaps } from '#/modules/memberships/operations/mail-invitations';
import { requireTenantInvites } from '#/modules/tenants/tenant-restrictions';
import { requireMemberManagement } from '#/permissions/role-assignment';

/**
 * Resends an invitation's email. Held and pending ones answer 204 alike; a missing, foreign or declined row is 404.
 * @throws AppError 403 `restrict_by_tenant_kind` in a tenant whose kind invites no one.
 * @throws AppError 429 `invitation_limit_reached` past the tenant's daily mails, from {@link mailWithinCaps}.
 */
export async function resendPendingInvitationOp(ctx: UserContext, id: string) {
  const invitation = await findInvitationInOrg(ctx, { id });
  if (!invitation || invitation.status === 'declined') throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'invitation' } });

  // After the check, the link and mail go out in their own transaction, whose read waits for a change in flight.
  await requireMemberManagement(ctx, { channelId: invitation.channelId, channelType: invitation.channelType }, [invitation.role], 'update');
  requireTenantInvites(ctx.var.tenant);

  // The channel's publish sends a held invitation; an earlier resend would let the invitee into the draft.
  if (invitation.status === 'held') return;

  await mailWithinCaps(ctx, { invitations: [invitation], organization: ctx.var.organization, by: ctx.var.user.id });
}
