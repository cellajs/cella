// review status:unreviewed

import { buildNotificationPath } from 'shared/notification-link';
import type { RequestContext } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { acceptFollowedInvitation, type FollowedInvitation } from '#/modules/auth/core/invitations/operations/accept-followed-invitation';
import { spendRedeemedLink } from '#/modules/auth/core/tokens/token-lifecycle';
import type { TokenModel } from '#/modules/auth/core/tokens/tokens-queries';
import { finishSignIn } from '#/modules/auth/flows/finish-sign-in';
import { markEmailProven } from '#/modules/user/operations/email-proof';
import { findUserById } from '#/modules/user/user-queries';
import { log } from '#/utils/logger';

const dbCtx = { var: { db: baseDb } };

/**
 * Signs in the user a redeemed link names, accepting the invitation this browser followed, else the asking browser's.
 * The link is spent after the sign-in, also when a second factor follows: a failed challenge needs a new link.
 */
export const signInWithMagicLink = async (ctx: RequestContext, token: TokenModel, followed: FollowedInvitation | null) => {
  if (!token.userId) throw new AppError(500, 'server_error', 'error');

  const user = await findUserById(dbCtx, { id: token.userId });
  if (!user) throw new AppError(404, 'not_found', 'error', { entityType: 'user', meta: { userId: token.userId } });

  // An address missing from the account is logged, not fatal: the sign-in is the point here.
  const verified = await markEmailProven(dbCtx, { userId: user.id, email: token.email, via: 'magic' });
  if (!verified) log.error('Magic link address is not on the account', { userId: user.id });

  const asked = token.followedInvitationId ? { invitationId: token.followedInvitationId, email: token.email } : null;
  const joined = await acceptFollowedInvitation(user, { provenEmail: token.email, followed: followed ?? asked });

  const response = await finishSignIn(ctx, user, 'magic', token.redirectPath ?? (joined && buildNotificationPath(joined)));
  await spendRedeemedLink(token.id);
  return response;
};
