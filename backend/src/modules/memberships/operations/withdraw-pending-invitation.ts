import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { writeTransaction } from '#/db/write-transaction';
import { deleteInvitations, findInvitationInOrg } from '#/modules/memberships/invitations-queries';
import { assertManagesMember, countedRole, withStoredMemberships } from '#/permissions/role-grant';
import { log } from '#/utils/logger';

/**
 * Withdraws an invitation, named by the pending row's own id: the row and its links go, and it frees its seat. The
 * caller needs to manage members at its role on the invited channel (`assertManagesMember`). A missing, foreign or
 * declined row is 404: a decline is the invitee's answer, and its row keeps the address from being invited again until
 * the sweep removes it.
 * @throws AppError 409 `write_conflict` when the invitation went or changed role after the check read it.
 */
export async function withdrawPendingInvitationOp(ctx: UserContext, id: string) {
  const invitation = await findInvitationInOrg(ctx, { id });
  if (!invitation || invitation.status === 'declined') throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'invitation' } });

  // Withdrawing removes a row, as removing a member does, so an archived channel allows it.
  const channel = { channelId: invitation.channelId, channelType: invitation.channelType };
  await writeTransaction(ctx, async (txCtx) => {
    const role = countedRole(invitation.channelType, invitation.role);
    await assertManagesMember(await withStoredMemberships(txCtx), channel, [role], 'update', { ignoreArchive: true });
    await deleteInvitations(txCtx, { ids: [invitation.id], heldRole: invitation.role });
  });

  log.info('Membership invitation withdrawn', { invitationId: invitation.id });
}
