// review:unreviewed

import type { RequestContext } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { spendCookieToken } from '#/modules/auth/core/tokens/token-lifecycle';
import type { UserWithActorTimes } from '#/modules/user/helpers/select';
import { findUserById } from '#/modules/user/user-queries';

/**
 * Spends this browser's `sso-add-identity` token, only while the session that issued it lives, and returns its account.
 * @throws AppError 401 `sso-add-identity_not_found` without an active add-identity token, 404 `not_found` when its user is gone.
 */
export const spendAddIdentityToken = async (ctx: RequestContext): Promise<UserWithActorTimes> => {
  const addIdentityToken = await spendCookieToken(ctx, 'sso-add-identity');
  if (!addIdentityToken?.userId || !addIdentityToken.sessionId) throw new AppError(401, 'sso-add-identity_not_found', 'warn');

  const user = await findUserById({ var: { db: baseDb } }, { id: addIdentityToken.userId });
  if (!user) throw new AppError(404, 'not_found', 'error', { entityType: 'user' });
  return user;
};
