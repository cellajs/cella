// review:unreviewed

import type { UserContext } from '#/core/context';
import { endMyOtherSessions } from '#/modules/auth/account/operations/revoke-my-sessions';
import type { AuthMethod } from '#/modules/auth/core/auth-methods';
import { authMethodLabels } from '#/modules/auth/core/general/helpers/auth-method-labels';
import { sendAccountSecurityEmail } from '#/modules/auth/core/general/helpers/send-account-security-email';
import { deleteMagicTokensTo } from '#/modules/auth/core/tokens/tokens-queries';
import { findConnectionById } from '#/modules/connections/connections-queries';
import { deleteSsoIdentities } from '#/modules/user/identities-queries';
import { deleteSecondaryEmails } from '#/modules/user/user-queries';

/** Deletes an institution identity from the current user and revokes other sessions; ignores unknown ids. */
export async function deleteMyIdentityOp(ctx: UserContext, identityId: string) {
  const { user } = ctx.var;

  const [deleted] = await deleteSsoIdentities(ctx, { userId: user.id, id: identityId });
  if (!deleted) return;

  await endMyOtherSessions(ctx);
  // Fall back to the federation label if the SSO connection was deleted.
  const connection = deleted.connectionId ? await findConnectionById(ctx, { id: deleted.connectionId }) : undefined;
  const provider = connection?.name ?? authMethodLabels[deleted.provider as AuthMethod] ?? deleted.provider;
  sendAccountSecurityEmail(user, 'identity-removed', { provider });
}

/** Deletes a secondary email from the current user, deletes its magic-link tokens, and revokes other sessions; ignores primary or unknown ids. */
export async function deleteMyEmailOp(ctx: UserContext, emailId: string) {
  const { user } = ctx.var;

  // One transaction: no link sent to the deleted address outlives it.
  const emails = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const deleted = await deleteSecondaryEmails(txCtx, { userId: user.id, primary: user.email, id: emailId });
    await deleteMagicTokensTo(txCtx, { userId: user.id, emails: deleted });
    return deleted;
  });
  if (!emails.length) return;

  await endMyOtherSessions(ctx);
  sendAccountSecurityEmail(user, 'email-removed', { email: emails[0] });
}
