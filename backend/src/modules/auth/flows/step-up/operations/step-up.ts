// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { AppError } from '#/core/app-error';
import type { RequestContext, UserContext } from '#/core/context';
import { findStepUp } from '#/modules/auth/core/step-up/operations/find-step-up';
import { stampStepUp } from '#/modules/auth/core/step-up/operations/stamp-step-up';
import { spendCodeToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { verifyPasskeyAssertion } from '#/modules/auth/flows/passkeys/operations/passkey-challenges';
import type { stepUpBodySchema } from '#/modules/auth/flows/step-up/step-up-schema';
import { verifyTotp } from '#/modules/auth/flows/totps/operations/verify-totp';
import { log } from '#/utils/logger';

/**
 * Steps this session up on one proof: a passkey assertion, a TOTP code or an emailed code.
 * @throws AppError 400 `invalid_request` without a proof the user may give, 401 `invalid_proof` for a wrong or used
 *   emailed code, 401 `session_expired` for a session that ended meanwhile, and what the factor checks throw.
 */
export async function stepUpOp(ctx: RequestContext & UserContext, body: z.infer<typeof stepUpBodySchema>) {
  const { user, session } = ctx.var;
  const { passkeyAssertion, totpCode, emailCode } = body;

  const via = passkeyAssertion ? 'passkey' : totpCode ? 'totp' : emailCode ? 'email' : null;
  // The `enroll` methods are every proof this endpoint takes: the factors held, and the email where it is offered.
  const { methods } = await findStepUp(ctx, 'enroll');
  const proofNotOffered = !via || !methods.includes(via);
  if (proofNotOffered) throw new AppError(400, 'invalid_request', 'warn', { meta: { reason: 'proof_not_offered' } });

  if (passkeyAssertion) await verifyPasskeyAssertion(ctx, { assertion: passkeyAssertion, purpose: 'step-up', userId: user.id });
  if (totpCode) await verifyTotp({ user, code: totpCode });
  if (emailCode && !(await spendCodeToken({ kind: 'step-up', sessionId: session.id, code: emailCode }))) {
    throw new AppError(401, 'invalid_proof', 'warn');
  }

  if (!(await stampStepUp(ctx, via))) throw new AppError(401, 'session_expired', 'warn');
  log.info('Session stepped up', { via });
}
