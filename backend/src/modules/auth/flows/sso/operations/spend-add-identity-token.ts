// review:unreviewed

import { AppError } from '#/core/app-error';
import type { RequestContext } from '#/core/context';
import { baseDb } from '#/db/db';
import { spendCookieToken } from '#/modules/auth/core/tokens/token-lifecycle';
import type { UserWithActorTimes } from '#/modules/user/helpers/select';
import { requireUser } from '#/modules/user/operations/require-user';

/**
 * Spends this browser's `sso-add-identity` token while the issuing session is active, and returns its account.
 * @throws AppError 401 `sso-add-identity_not_found` without an active add-identity token, 404 `not_found` when its user is gone.
 */
export const spendAddIdentityToken = async (ctx: RequestContext): Promise<UserWithActorTimes> => {
  const addIdentityToken = await spendCookieToken(ctx, 'sso-add-identity');
  if (!addIdentityToken?.userId || !addIdentityToken.sessionId) throw new AppError(401, 'sso-add-identity_not_found', 'warn');

  return requireUser({ var: { db: baseDb } }, addIdentityToken.userId);
};
