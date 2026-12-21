// review:unreviewed

import type { DbContext } from '#/core/context';
import { AppError } from '#/core/error';
import { findUserById } from '#/modules/user/user-queries';

/**
 * The account a spent proof refers to: a token, a challenge or an identity.
 * @throws AppError 404 `not_found` when the account was deleted since the proof was issued.
 */
export const requireUser = async (ctx: DbContext, id: string) => {
  const user = await findUserById(ctx, { id });
  if (!user) throw new AppError(404, 'not_found', 'error', { entityType: 'user', meta: { userId: id } });
  return user;
};
