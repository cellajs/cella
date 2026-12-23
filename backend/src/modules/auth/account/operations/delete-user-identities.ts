// review:unreviewed

import type { UserContext } from '#/core/context';
import { findRecoveryTarget } from '#/modules/auth/account/operations/recovery-target';
import { revokeUserSessionsOp } from '#/modules/auth/account/operations/revoke-user-sessions';
import { sendAccountSecurityEmail } from '#/modules/auth/core/general/helpers/send-account-security-email';
import { deleteMagicTokensTo } from '#/modules/auth/core/tokens/tokens-queries';
import { deleteSsoIdentities } from '#/modules/user/identities-queries';
import { deleteSecondaryEmails } from '#/modules/user/user-queries';

/**
 * Removes all institution identities and secondary emails for a target user and revokes their sessions.
 * @throws Same errors as `findRecoveryTarget`.
 */
export async function deleteUserIdentitiesOp(ctx: UserContext, userId: string) {
  const user = await findRecoveryTarget(ctx, userId);

  const removed = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const identities = await deleteSsoIdentities(txCtx, { userId });
    const emails = await deleteSecondaryEmails(txCtx, { userId, primary: user.email });
    await deleteMagicTokensTo(txCtx, { userId, emails });
    return { identities: identities.length, emails: emails.length };
  });

  if (removed.identities + removed.emails > 0) sendAccountSecurityEmail(user, 'admin-identities-removed');
  await revokeUserSessionsOp(ctx, userId);

  return removed;
}
