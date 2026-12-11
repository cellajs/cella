// review status:unreviewed

import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { findServedUserById } from '#/modules/user/user-queries';

/**
 * The signed-in user as `User` serves them, read again after the guard.
 * @throws AppError 401 `no_session` when the account was deleted while the request ran: its sessions went with it.
 */
export async function readSignedInUser(ctx: UserContext) {
  const user = await findServedUserById(ctx, { id: ctx.var.user.id });
  if (!user) throw new AppError(401, 'no_session', 'warn');
  return user;
}
