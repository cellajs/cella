// review:unreviewed

import type { UserContext } from '#/core/context';
import { endMyOtherSessions } from '#/modules/auth/account/operations/revoke-my-sessions';
import type { AuthMethod } from '#/modules/auth/core/auth-methods';
import { authMethodLabels } from '#/modules/auth/core/general/helpers/auth-method-labels';
import { sendAccountSecurityEmail } from '#/modules/auth/core/general/helpers/send-account-security-email';
import { deleteMagicTokensTo } from '#/modules/auth/core/tokens/tokens-queries';
import { findConnectionById } from '#/modules/connections/connections-queries';
import { deleteConnectedIdentities } from '#/modules/user/identities-queries';
import { deleteSecondaryEmails } from '#/modules/user/user-queries';

/**
 * Disconnects an institution account from the signed-in user. Whoever signed in through it is out:
 * the user's other sessions end. An id the user does not hold changes nothing.
 */
export async function removeMyIdentityOp(ctx: UserContext, identityId: string) {
  const { user } = ctx.var;

  const [removed] = await deleteConnectedIdentities(ctx, { userId: user.id, id: identityId });
  if (!removed) return;

  await endMyOtherSessions(ctx);
  // The institution's name; the federation's once the connection is deleted, from the method slug the identity stores.
  const connection = removed.connectionId ? await findConnectionById(ctx, { id: removed.connectionId }) : undefined;
  const provider = connection?.name ?? authMethodLabels[removed.provider as AuthMethod] ?? removed.provider;
  sendAccountSecurityEmail(user, 'provider-disconnected', { provider });
}

/**
 * Removes a proven address besides the primary from the signed-in user: a sign-in link to it no longer reaches the
 * account, and the user's other sessions end. An id the user does not hold, or the primary's, changes nothing.
 */
export async function removeMyEmailOp(ctx: UserContext, emailId: string) {
  const { user } = ctx.var;

  const emails = await deleteSecondaryEmails(ctx, { userId: user.id, primary: user.email, id: emailId });
  if (!emails.length) return;

  await deleteMagicTokensTo(ctx, { userId: user.id, emails });
  await endMyOtherSessions(ctx);
  sendAccountSecurityEmail(user, 'email-removed', { email: emails[0] });
}
