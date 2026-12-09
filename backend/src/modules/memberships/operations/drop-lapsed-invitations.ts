import type { DbContext } from '#/core/context';
import type { MembershipChannel } from '#/lib/module';
import { findSystemPowerHolders } from '#/modules/auth/core';
import type { MembershipBaseModel } from '#/modules/memberships/helpers/select';
import type { InvitationModel } from '#/modules/memberships/invitations-db';
import { deleteLapsedInvitations } from '#/modules/memberships/invitations-queries';
import { findMembershipsByUserIds } from '#/modules/memberships/memberships-queries';
import { accessFrom } from '#/permissions/access';
import { mayInvite } from '#/permissions/role-assignment';

type Judged = { invitation: InvitationModel; channel: MembershipChannel };

/** The sender an accept rechecks: the last manager who vouched for the invitation (`updatedBy`), else its inviter. */
export const invitationSenderId = (invitation: Pick<InvitationModel, 'createdBy' | 'updatedAt' | 'updatedBy'>) =>
  invitation.updatedAt === null ? invitation.createdBy : invitation.updatedBy;

/** Invitations whose sender is gone or, judged by `bindings` and current system power, may no longer send them. */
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
 * Deletes the lapsed invitations and returns the others.
 * Senders are read unlocked: an invitation judged while its sender is being raised lapses and needs a resend.
 */
export const dropLapsedInvitations = async <T extends Judged>(ctx: DbContext, items: T[]): Promise<T[]> => {
  const senderIds = [...new Set(items.flatMap(({ invitation }) => invitationSenderId(invitation) ?? []))];
  const bindings = senderIds.length ? await findMembershipsByUserIds(ctx, { userIds: senderIds }) : [];
  const lapsed = new Set(await findLapsedInvitations(ctx, items, bindings));
  await deleteLapsedInvitations(ctx, { invitations: [...lapsed].map(({ invitation }) => invitation) });
  return items.filter((item) => !lapsed.has(item));
};
