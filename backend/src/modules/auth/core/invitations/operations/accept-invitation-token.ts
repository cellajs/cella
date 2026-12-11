// review status:unreviewed

import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import type { TokenModel } from '#/modules/auth/core/tokens/tokens-queries';
import { acceptInvitationByTokenOp } from '#/modules/memberships/operations/answer-invitation';
import { findUserByEmail } from '#/modules/user/user-queries';

/**
 * Accepts the invitation behind a validated token as the signed-in user; an opened link alone proves nothing.
 * Never adds the invited address to the account: every address an account holds signs in to it.
 * @throws AppError 409 `user_mismatch` for a token issued for another account or an address another account holds.
 * @throws AppError 403 `invitation_address_unproven` for an account without the address and a token not issued for it.
 * @throws AppError 403 `anonymous_account` from the accept for an account without a proven address.
 */
export async function acceptInvitationTokenOp(ctx: UserContext, token: TokenModel) {
  const { invitationId, email, userId } = token;
  if (!invitationId) throw new AppError(400, 'invalid_request', 'warn');

  const user = ctx.var.user;

  // A token issued for a user is that user's alone, whoever holds the link.
  if (userId && userId !== user.id) throw new AppError(409, 'user_mismatch', 'warn');

  const holder = await findUserByEmail(ctx, { email });
  if (holder && holder.id !== user.id) throw new AppError(409, 'user_mismatch', 'warn');

  // A token issued for this account reached it through the invited inbox.
  if (!holder && userId !== user.id) throw new AppError(403, 'invitation_address_unproven', 'info', { meta: { email } });

  return acceptInvitationByTokenOp(ctx, invitationId);
}
