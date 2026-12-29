// review:unreviewed

import type { RequestContext, UserContext } from '#/core/context';
import { issueCookieToken } from '#/modules/auth/core/tokens/token-lifecycle';

/**
 * Binds this browser's next identity add to the signed-in user. The federation callback is a cross-site navigation:
 * the Lax cookie identifies the account while the requesting session is active.
 */
export async function startSsoAddIdentityOp(ctx: RequestContext & UserContext) {
  const { user, session } = ctx.var;
  await issueCookieToken(ctx, { kind: 'sso-add-identity', userId: user.id, email: user.email, createdBy: user.id, sessionId: session.id });
}
