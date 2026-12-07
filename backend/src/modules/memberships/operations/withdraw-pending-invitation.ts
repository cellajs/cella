import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { deleteInvitations, findInvitationInOrg } from '#/modules/memberships/invitations-queries';
import { assertManagesMember } from '#/permissions/role-grant';
import { log } from '#/utils/logger';

/**
 * Withdraws an invitation, named by the pending row's own id: the row and its links go, and it frees its seat. The
 * caller needs to manage members at its role on the invited channel (`assertManagesMember`). A missing, foreign or
 * declined row is 404: a decline is the invitee's answer, and its row keeps the address from being invited again until
 * the sweep removes it.
 */
export async function withdrawPendingInvitationOp(ctx: UserContext, id: string) {
  const invitation = await findInvitationInOrg(ctx, { id });
  if (!invitation || invitation.status === 'declined') throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'invitation' } });

  // Withdrawing removes a row, as removing a member does, so an archived channel allows it.
  const channel = { channelId: invitation.channelId, channelType: invitation.channelType };
  await assertManagesMember(ctx, channel, [invitation.role], 'update', { ignoreArchive: true });

  await deleteInvitations(ctx, { ids: [invitation.id] });

  log.info('Membership invitation withdrawn', { invitationId: invitation.id });
}
