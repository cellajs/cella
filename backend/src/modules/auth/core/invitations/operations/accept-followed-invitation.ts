import type { Context } from 'hono';
import type { NotificationLinkSearch } from 'shared/notification-link';
import type { Env } from '#/core/context';
import { baseDb } from '#/db/db';
import { readMemberships } from '#/middlewares/guard/membership-cache';
import { findLiveBoundToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { findInvitationById } from '#/modules/memberships/invitations-queries';
import { handleMembershipInvitationOp } from '#/modules/memberships/operations/handle-membership-invitation';
import type { UserModel } from '#/modules/user/user-db';
import { log } from '#/utils/logger';

/** A membership invitation whose emailed link this browser opened. */
export interface FollowedInvitation {
  invitationId: string;
  /** The invited address, as the invitation's link holds it. */
  email: string;
}

/**
 * The membership invitation whose link this browser opened; null when no link was opened and for a system invitation.
 * Read it before the sign-in proves the inbox: that proof's claim deletes the links of the invitations it binds.
 */
export const findFollowedInvitation = async (ctx: Context<Env>): Promise<FollowedInvitation | null> => {
  const token = await findLiveBoundToken(ctx, 'invitation');
  if (!token?.invitationId) return null;
  return { invitationId: token.invitationId, email: token.email };
};

/** The channel an accepted invitation joined, located by the notification link's fields. */
export type JoinedChannel = Pick<NotificationLinkSearch, 'tenantId' | 'organizationId' | 'channelId' | 'channelType'>;

interface AcceptFollowedInvitationOpts {
  /** Proven by a magic link or a verification mail, or by the provider together with the invitation link. */
  provenEmail: string;
  followed: FollowedInvitation | null;
}

/**
 * Accepts the invitation whose link was opened, once the sign-in proved its address, for an account without MFA.
 * A refusal or a failure never fails the sign-in.
 * @returns The channel joined, where the sign-in then lands; null when nothing was accepted.
 */
export const acceptFollowedInvitation = async (
  user: UserModel,
  { provenEmail, followed }: AcceptFollowedInvitationOpts,
): Promise<JoinedChannel | null> => {
  if (!followed || user.mfaRequired || followed.email.toLowerCase() !== provenEmail.toLowerCase()) return null;

  const { invitationId } = followed;
  try {
    // Read before the accept, which deletes the row
    const invitation = await findInvitationById({ var: { db: baseDb } }, { id: invitationId });
    if (!invitation) return null;
    const { memberships } = await readMemberships(user.id);
    await handleMembershipInvitationOp({ var: { db: baseDb, user, memberships } }, invitationId, 'accept');
    const { tenantId, organizationId, channelId, channelType } = invitation;
    return { tenantId, organizationId, channelId, channelType };
  } catch (err) {
    log.warn('Followed invitation not accepted at sign-in', { err, userId: user.id, invitationId });
    return null;
  }
};
