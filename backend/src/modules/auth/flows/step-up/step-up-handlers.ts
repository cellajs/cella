// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import { AppError } from '#/core/app-error';
import type { Env } from '#/core/context';
import { findStepUp } from '#/modules/auth/core/step-up/operations/find-step-up';
import { stampStepUp } from '#/modules/auth/core/step-up/operations/stamp-step-up';
import { spendCodeToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { issuePasskeyChallenge, verifyPasskeyAssertion } from '#/modules/auth/flows/passkeys/operations/passkey-challenges';
import { sendStepUpCodeOp } from '#/modules/auth/flows/step-up/operations/send-step-up-code';
import { authStepUpRoutes } from '#/modules/auth/flows/step-up/step-up-routes';
import { verifyTotp } from '#/modules/auth/flows/totps/operations/verify-totp';
import { log } from '#/utils/logger';

const app = new OpenAPIHono<Env>();

app.openapi(authStepUpRoutes.getStepUp, async (ctx) => {
  const { kind } = ctx.req.valid('query');
  const { steppedUp, methods } = await findStepUp(ctx, kind);
  return ctx.json({ steppedUp, methods }, 200);
});

app.openapi(authStepUpRoutes.generateStepUpPasskeyChallenge, async (ctx) => {
  // Issued for this account and for step-up only: a sign-in or MFA challenge is never accepted as step-up proof.
  return ctx.json(await issuePasskeyChallenge(ctx, { purpose: 'step-up', userId: ctx.var.user.id }), 200);
});

app.openapi(authStepUpRoutes.stepUp, async (ctx) => {
  const { user, session } = ctx.var;
  const { passkeyAssertion, totpCode, emailCode } = ctx.req.valid('json');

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

  return ctx.body(null, 204);
});

app.openapi(authStepUpRoutes.sendStepUpCode, async (ctx) => {
  await sendStepUpCodeOp(ctx);
  return ctx.body(null, 204);
});

export const authStepUpHandlers = app;
