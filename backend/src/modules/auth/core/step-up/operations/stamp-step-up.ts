// review status:unreviewed

import type { RequestContext, UserContext } from '#/core/context';
import { recordSecurityEvent } from '#/modules/activities/record-security-event';
import type { StepUpProof } from '#/modules/auth/core/auth-methods';
import { setAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { updateSessionSteppedUp } from '#/modules/auth/core/sessions/sessions-queries';
import { stepUpWindow } from '#/modules/auth/core/step-up/helpers/step-up';
import { newHashedToken } from '#/utils/hash-token';

/**
 * Stamps this request's session stepped up by `via` and sets the step-up cookie the stamp counts with.
 * A copy of the session cookie made before the proof lacks the step-up cookie.
 * @returns Whether the session was stamped; false once it ended.
 */
export const stampStepUp = async (ctx: RequestContext & UserContext, via: StepUpProof): Promise<boolean> => {
  const { raw, hash } = newHashedToken();
  const stamped = await updateSessionSteppedUp(ctx, { id: ctx.var.session.id, userId: ctx.var.user.id, via, secretHash: hash });
  if (stamped) {
    setAuthCookie(ctx, 'session-step-up', raw, stepUpWindow);
    await recordSecurityEvent('auth.step_up', { outcome: 'success', subject: { entityType: 'user', id: ctx.var.user.id }, details: { via } });
  }
  return !!stamped;
};
