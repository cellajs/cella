// review status:unreviewed

import { AppError } from '#/core/error';
import type { Tx } from '#/db/db';
import { maySignUp } from '#/modules/auth/core/invitations/operations/may-sign-up';
import type { TokenModel } from '#/modules/auth/core/tokens/tokens-queries';
import { createAccount } from '#/modules/user/operations/create-account';
import { findUserByEmail } from '#/modules/user/user-queries';
import { log } from '#/utils/logger';
import { displayNameFromEmail, slugFromEmail } from '#/utils/slug';

/**
 * Finds or creates the account a sign-up link signs in to, inside the transaction that redeems the link.
 * @throws AppError 403 `sign_up_restricted` when the address may not sign up at the click.
 */
export const resolveMagicLinkAccount = async (tx: Tx, token: TokenModel): Promise<string> => {
  const txCtx = { var: { db: tx } };

  const holder = await findUserByEmail(txCtx, { email: token.email });
  if (holder) return holder.id;

  const admitted = await maySignUp(txCtx, { email: token.email, assertedThrough: token.connectionId });
  if (!admitted) throw new AppError(403, 'sign_up_restricted', 'info');

  const name = displayNameFromEmail(token.email);
  const [givenName, ...familyNames] = name.split(' ');
  const newUser = { email: token.email, slug: slugFromEmail(token.email), name, givenName, familyName: familyNames.join(' ') || undefined };
  const user = await createAccount(txCtx, { newUser, via: 'magic' });

  log.info('User created via magic link sign-up', { userId: user.id });
  return user.id;
};
