// review status:unreviewed

import type { DbContext } from '#/core/context';
import { AppError } from '#/core/error';
import { claimEmailForUser } from '#/modules/user/operations/claim-email';
import { type EmailProofOpts, updateEmailProof, upsertProvenEmail } from '#/modules/user/user-queries';

/**
 * Records an inbox proof on the user's address and claims the invitations waiting for it.
 * @returns false when the account does not hold the address: drift to report, never to ignore.
 */
export const markEmailProven = async (ctx: DbContext, { userId, email, via }: EmailProofOpts): Promise<boolean> => {
  const stamped = await updateEmailProof(ctx, { userId, email, via });
  if (!stamped) return false;

  await claimEmailForUser(ctx, { userId, email });
  return true;
};

/** For flows whose whole purpose is verification: an address the account does not hold fails the request. */
export const requireEmailProven = async (ctx: DbContext, opts: EmailProofOpts): Promise<void> => {
  if (await markEmailProven(ctx, opts)) return;
  throw new AppError(500, 'server_error', 'error', { meta: { reason: 'verified_address_not_on_account', userId: opts.userId } });
};

/**
 * Adds an inbox the user just proved, or refreshes its stamps when the user already holds it.
 * @throws AppError 409 `oauth_conflict` when another account holds the address: a proof never moves an address.
 */
export const addProvenEmail = async (ctx: DbContext, { userId, email, via }: EmailProofOpts): Promise<void> => {
  // No row back: another account holds the address.
  const row = await upsertProvenEmail(ctx, { userId, email, via });
  if (!row) throw new AppError(409, 'oauth_conflict', 'warn');

  await claimEmailForUser(ctx, { userId, email });
};
