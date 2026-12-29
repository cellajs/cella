// review:unreviewed

import type { UserContext } from '#/core/context';
import type { StepUpKind } from '#/modules/auth/core/step-up/helpers/step-up';
import { findStepUp } from '#/modules/auth/core/step-up/operations/find-step-up';

/** Whether the session stands stepped up for `kind`, and the methods its user can offer. */
export async function getStepUpOp(ctx: UserContext, kind: StepUpKind) {
  const { steppedUp, methods } = await findStepUp(ctx, kind);
  return { steppedUp, methods };
}
