// review status:unreviewed

import type { OrgContext, UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { writeTransaction } from '#/db/write-transaction';
import { deleteInvitations, findInvitationInOrg } from '#/modules/memberships/invitations-queries';
import { countedRole, requireMemberManagement } from '#/permissions/role-assignment';
import { log } from '#/utils/logger';

/**
 * Withdraws an invitation and its links. A missing, foreign or declined row is 404; a decline is the invitee's answer.
 * @throws AppError 409 `write_conflict` when the invitation went or changed role after the check read it.
 */
export async function withdrawPendingInvitationOp(ctx: UserContext & OrgContext, id: string) {
  const invitation = await findInvitationInOrg(ctx, { id });
  if (!invitation || invitation.status === 'declined') throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'invitation' } });

  // Withdrawing removes a row, like removing a member: an archived channel allows it.
  const channel = { channelId: invitation.channelId, channelType: invitation.channelType };
  await writeTransaction(ctx, async (txCtx) => {
    const role = countedRole(invitation.channelType, invitation.role);
    await requireMemberManagement(txCtx, channel, [role], 'update', { ignoreArchive: true });
    await deleteInvitations(txCtx, { ids: [invitation.id], checkedRole: invitation.role });
  });

  log.info('Membership invitation withdrawn', { invitationId: invitation.id });
}
