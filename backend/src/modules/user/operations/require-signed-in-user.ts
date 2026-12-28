// review:unreviewed

import { AppError } from '#/core/app-error';
import type { UserContext } from '#/core/context';
import { findServedUserById } from '#/modules/user/user-queries';

/**
 * The signed-in user as `User` serves them, queried again after the guard.
 * @throws AppError 401 `no_session` when the account was deleted while the request ran: its sessions went with it.
 */
export async function requireSignedInUser(ctx: UserContext) {
  const user = await findServedUserById(ctx, { id: ctx.var.user.id });
  if (!user) throw new AppError(401, 'no_session', 'warn');
  return user;
}
