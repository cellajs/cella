// review:unreviewed

import { buildNotificationPath } from 'shared/notification-link';
import type { RequestContext } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { acceptFollowedInvitation, type FollowedInvitation } from '#/modules/auth/core/invitations/operations/accept-followed-invitation';
import { spendRedeemedLink } from '#/modules/auth/core/tokens/token-lifecycle';
import type { TokenModel } from '#/modules/auth/core/tokens/tokens-queries';
import { finishSignIn } from '#/modules/auth/flows/finish-sign-in';
import { recordEmailProof } from '#/modules/user/operations/email-proof';
import { requireUser } from '#/modules/user/operations/require-user';

const dbCtx = { var: { db: baseDb } };

/**
 * Signs in the user identified by a redeemed link, accepting the invitation this browser followed or the requester's.
 * Spends the link after sign-in, including when an MFA challenge follows.
 * @throws AppError 401 `magic_not_found` when the account no longer holds the link's address.
 */
export const signInWithMagicLink = async (ctx: RequestContext, token: TokenModel, followed: FollowedInvitation | null) => {
  if (!token.userId) throw new AppError(500, 'server_error', 'error');

  const user = await requireUser(dbCtx, token.userId);

  // A link signs in through an address the account holds: one removed since the link was sent signs nobody in.
  const verified = await recordEmailProof(dbCtx, { userId: user.id, email: token.email, via: 'magic' });
  if (!verified) throw new AppError(401, 'magic_not_found', 'warn', { meta: { userId: user.id } });

  const asked = token.followedInvitationId ? { invitationId: token.followedInvitationId, email: token.email } : null;
  const joined = await acceptFollowedInvitation(user, { provenEmail: token.email, followed: followed ?? asked });

  const response = await finishSignIn(ctx, user, 'magic', token.redirectPath ?? (joined && buildNotificationPath(joined)));
  await spendRedeemedLink(token.id);
  return response;
};
