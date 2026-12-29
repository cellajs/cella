// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from '#/core/context';
import { getStepUpOp } from '#/modules/auth/flows/step-up/operations/get-step-up';
import { issueStepUpPasskeyChallengeOp } from '#/modules/auth/flows/step-up/operations/issue-step-up-passkey-challenge';
import { sendStepUpCodeOp } from '#/modules/auth/flows/step-up/operations/send-step-up-code';
import { stepUpOp } from '#/modules/auth/flows/step-up/operations/step-up';
import { authStepUpRoutes } from '#/modules/auth/flows/step-up/step-up-routes';

const app = new OpenAPIHono<Env>();

app.openapi(authStepUpRoutes.getStepUp, async (ctx) => ctx.json(await getStepUpOp(ctx, ctx.req.valid('query').kind), 200));

app.openapi(authStepUpRoutes.issueStepUpPasskeyChallenge, async (ctx) => ctx.json(await issueStepUpPasskeyChallengeOp(ctx), 200));

app.openapi(authStepUpRoutes.sendStepUpCode, async (ctx) => {
  await sendStepUpCodeOp(ctx);
  return ctx.body(null, 204);
});

app.openapi(authStepUpRoutes.stepUp, async (ctx) => {
  await stepUpOp(ctx, ctx.req.valid('json'));
  return ctx.body(null, 204);
});

export const authStepUpHandlers = app;
