// review status:unreviewed

import type { RequestContext } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { spendCookieToken } from '#/modules/auth/core/tokens/token-lifecycle';
import type { UserWithActorTimes } from '#/modules/user/helpers/select';
import { findUserById } from '#/modules/user/user-queries';

/**
 * Spends this browser's `oauth-connect` token, only while the session that issued it lives, and returns its account.
 * @throws AppError 401 `oauth-connect_not_found` without a live connect token, 404 `not_found` when its user is gone.
 */
export const spendConnectToken = async (ctx: RequestContext): Promise<UserWithActorTimes> => {
  const connectToken = await spendCookieToken(ctx, 'oauth-connect');
  if (!connectToken?.userId || !connectToken.sessionId) throw new AppError(401, 'oauth-connect_not_found', 'warn');

  const user = await findUserById({ var: { db: baseDb } }, { id: connectToken.userId });
  if (!user) throw new AppError(404, 'not_found', 'error', { entityType: 'user' });
  return user;
};
