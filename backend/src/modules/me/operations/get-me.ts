// review status:unreviewed

import type { UserContext } from '#/core/context';
import { readSignedInUser } from '#/modules/user/operations/read-signed-in-user';

/** The signed-in user, whether the request has system admin access, and the session it presents. */
export async function getMeOp(ctx: UserContext) {
  const { id, expiresAt } = ctx.var.session;
  return { user: await readSignedInUser(ctx), isSystemAdmin: ctx.var.isSystemAdmin, session: { id, expiresAt } };
}
