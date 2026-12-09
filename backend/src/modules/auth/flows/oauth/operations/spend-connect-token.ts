import type { Context } from 'hono';
import type { Env } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { spendCookieToken } from '#/modules/auth/core/tokens/token-lifecycle';
import type { UserWithActorTimes } from '#/modules/user/helpers/select';
import { findUserById } from '#/modules/user/user-queries';

/**
 * Spends this browser's `oauth-connect` pin, only while the session that issued it lives, and returns its account.
 * @throws AppError 401 `oauth-connect_not_found` without a live pin, 404 `not_found` when its user is gone.
 */
export const spendConnectToken = async (ctx: Context<Env>): Promise<UserWithActorTimes> => {
  const pin = await spendCookieToken(ctx, 'oauth-connect');
  if (!pin?.userId || !pin.sessionId) throw new AppError(401, 'oauth-connect_not_found', 'warn');

  const user = await findUserById({ var: { db: baseDb } }, { id: pin.userId });
  if (!user) throw new AppError(404, 'not_found', 'error', { entityType: 'user' });
  return user;
};
