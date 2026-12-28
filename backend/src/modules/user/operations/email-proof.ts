// review:unreviewed

import { AppError } from '#/core/app-error';
import type { DbContext } from '#/core/context';
import { collectEmailInvitations } from '#/modules/user/operations/collect-email-invitations';
import { type EmailProofOpts, updateEmailProof, upsertProvenEmail } from '#/modules/user/user-queries';

/**
 * Records an inbox proof on the user's address and collects the invitations waiting for it.
 * @returns false when the account does not hold the address: drift to report, never to ignore.
 */
export const recordEmailProof = async (ctx: DbContext, { userId, email, via }: EmailProofOpts): Promise<boolean> => {
  const stamped = await updateEmailProof(ctx, { userId, email, via });
  if (!stamped) return false;

  await collectEmailInvitations(ctx, { userId, email });
  return true;
};

/**
 * Adds an inbox the user just proved, or refreshes its stamps when the user already holds it.
 * @throws AppError 409 `sso_conflict` when another account holds the address: a proof never moves an address.
 */
export const addProvenEmail = async (ctx: DbContext, { userId, email, via }: EmailProofOpts): Promise<void> => {
  // No row back: another account holds the address.
  const row = await upsertProvenEmail(ctx, { userId, email, via });
  if (!row) throw new AppError(409, 'sso_conflict', 'warn');

  await collectEmailInvitations(ctx, { userId, email });
};
