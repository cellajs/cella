import type { DbContext } from '#/core/context';
import type { MembershipEntity } from '#/lib/module';
import { findSystemPowerHolders } from '#/modules/auth/core';
import type { MembershipBaseModel } from '#/modules/memberships/helpers/select';
import type { InvitationModel } from '#/modules/memberships/invitations-db';
import { deleteLapsedInvitations } from '#/modules/memberships/invitations-queries';
import { findMembershipsByUserIds } from '#/modules/memberships/memberships-queries';
import { accessFrom } from '#/permissions/access';
import { mayInvite } from '#/permissions/role-assignment';

/** An invitation with the row of the channel it invites to. */
type Judged = { invitation: InvitationModel; channel: MembershipEntity };

/** The sender an accept asks again: the last manager who vouched for the invitation (`updatedBy`), else its inviter. */
export const invitationSenderId = (invitation: Pick<InvitationModel, 'createdBy' | 'updatedAt' | 'updatedBy'>) =>
  invitation.updatedAt === null ? invitation.createdBy : invitation.updatedBy;

/**
 * The invitations whose sender may no longer send them (`mayInvite`): they lapse. A sender is judged by `bindings`, their
 * memberships as stored, and the system power their account holds now (`findSystemPowerHolders`); one whose account is
 * gone may not send.
 */
export const findLapsedInvitations = async <T extends Judged>(ctx: DbContext, items: T[], bindings: MembershipBaseModel[]): Promise<T[]> => {
  const senderIds = [...new Set(items.flatMap(({ invitation }) => invitationSenderId(invitation) ?? []))];
  const powered = new Set<string>(senderIds.length ? (await findSystemPowerHolders(ctx, { userIds: senderIds })).map(({ userId }) => userId) : []);

  return items.filter(({ invitation, channel }) => {
    const senderId = invitationSenderId(invitation);
    if (!senderId) return true;
    const held = bindings.filter(({ userId, organizationId }) => userId === senderId && organizationId === invitation.organizationId);
    const access = accessFrom({ var: { actor: { id: senderId, bindings: held, scopes: null }, isSystemAdmin: powered.has(senderId) } });
    return !mayInvite(access, invitation.channelType, channel, invitation.role);
  });
};

/**
 * Deletes the invitations whose sender may no longer send them, as their accept does, and returns the others. The
 * senders' memberships are read in one query, unlocked: an invitation judged while its sender is being raised lapses,
 * and a manager sends it again.
 */
export const dropLapsedInvitations = async <T extends Judged>(ctx: DbContext, items: T[]): Promise<T[]> => {
  const senderIds = [...new Set(items.flatMap(({ invitation }) => invitationSenderId(invitation) ?? []))];
  const bindings = senderIds.length ? await findMembershipsByUserIds(ctx, { userIds: senderIds }) : [];
  const lapsed = new Set(await findLapsedInvitations(ctx, items, bindings));
  await deleteLapsedInvitations(ctx, { invitations: [...lapsed].map(({ invitation }) => invitation) });
  return items.filter((item) => !lapsed.has(item));
};
