// review status:unreviewed

import type { UserContext } from '#/core/context';
import { findRecoveryTarget } from '#/modules/auth/account/operations/recovery-target';
import { revokeUserSessionsOp } from '#/modules/auth/account/operations/revoke-user-sessions';
import { sendAccountSecurityEmail } from '#/modules/auth/core/general/helpers/send-account-security-email';
import { deleteMagicTokensTo } from '#/modules/auth/core/tokens/tokens-queries';
import { deleteConnectedIdentities } from '#/modules/user/identities-queries';
import { deleteSecondaryEmails } from '#/modules/user/user-queries';

/**
 * Removes what a person who took over another user's account may have added to keep signing in: every connected
 * provider and institution account and every address besides the primary. The user's sessions end with them.
 * @throws What `findRecoveryTarget` throws.
 */
export async function removeUserIdentitiesOp(ctx: UserContext, userId: string) {
  const user = await findRecoveryTarget(ctx, userId);

  const removed = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const identities = await deleteConnectedIdentities(txCtx, { userId });
    const emails = await deleteSecondaryEmails(txCtx, { userId, primary: user.email });
    await deleteMagicTokensTo(txCtx, { userId, emails });
    return { identities: identities.length, emails: emails.length };
  });

  if (removed.identities + removed.emails > 0) sendAccountSecurityEmail(user, 'admin-identities-removed');
  await revokeUserSessionsOp(ctx, userId);

  return removed;
}
