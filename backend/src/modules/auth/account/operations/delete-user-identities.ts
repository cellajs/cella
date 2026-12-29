// review:unreviewed

import type { UserContext } from '#/core/context';
import { requireRecoveryTarget } from '#/modules/auth/account/operations/require-recovery-target';
import { revokeUserSessionsOp } from '#/modules/auth/account/operations/revoke-user-sessions';
import { sendAccountSecurityEmail } from '#/modules/auth/core/helpers/send-account-security-email';
import { deleteMagicTokensTo } from '#/modules/auth/core/tokens/tokens-queries';
import { deleteSsoIdentities } from '#/modules/user/identities-queries';
import { deleteSecondaryEmails } from '#/modules/user/user-queries';

/**
 * Deletes all institution identities and secondary emails for a target user and revokes their sessions.
 * @throws Same errors as `requireRecoveryTarget`.
 */
export async function deleteUserIdentitiesOp(ctx: UserContext, userId: string) {
  const user = await requireRecoveryTarget(ctx, userId);

  const deleted = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const identities = await deleteSsoIdentities(txCtx, { userId });
    const emails = await deleteSecondaryEmails(txCtx, { userId, primary: user.email });
    await deleteMagicTokensTo(txCtx, { userId, emails });
    return { identities: identities.length, emails: emails.length };
  });

  if (deleted.identities + deleted.emails > 0) sendAccountSecurityEmail(user, 'admin-identities-removed');
  await revokeUserSessionsOp(ctx, userId);

  return deleted;
}
