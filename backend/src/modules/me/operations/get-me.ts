// review:unreviewed

import type { UserContext } from '#/core/context';
import { requireSignedInUser } from '#/modules/user/operations/require-signed-in-user';

/** The signed-in user, whether they are a system admin, also when a step-up must come first, and the session they present. */
export async function getMeOp(ctx: UserContext) {
  const { session, isSystemAdmin, systemRoleStepUpMethods } = ctx.var;
  return {
    user: await requireSignedInUser(ctx),
    isSystemAdmin: isSystemAdmin || !!systemRoleStepUpMethods,
    session: { id: session.id, expiresAt: session.expiresAt },
  };
}
