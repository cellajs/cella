// review:unreviewed

import { AppError } from '#/core/app-error';
import type { UserContext } from '#/core/context';
import { findSystemRole } from '#/modules/system/system-queries';
import { findUserById } from '#/modules/user/user-queries';

/**
 * Loads the target user for admin account recovery; blocks recovering own account or another system admin.
 * @throws AppError 404 when no user matches `userId`.
 * @throws AppError 400 `invalid_request` for the caller's own account.
 * @throws AppError 403 `forbidden` for another system admin.
 */
export const findRecoveryTarget = async (ctx: UserContext, userId: string) => {
  const user = await findUserById(ctx, { id: userId });
  if (!user) throw new AppError(404, 'not_found', 'warn', { entityType: 'user' });
  if (user.id === ctx.var.user.id) throw new AppError(400, 'invalid_request', 'warn', { meta: { reason: 'own_account' } });
  if (await findSystemRole(ctx, { userId, role: 'admin' })) throw new AppError(403, 'forbidden', 'warn', { meta: { reason: 'system_admin' } });
  return user;
};
