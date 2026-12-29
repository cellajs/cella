// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import type { Env } from '#/core/context';
import { createPasskeyOp } from '#/modules/auth/flows/passkeys/operations/create-passkey';
import { deletePasskeyOp } from '#/modules/auth/flows/passkeys/operations/delete-passkey';
import { issuePasskeyChallengeOp } from '#/modules/auth/flows/passkeys/operations/issue-passkey-challenge';
import { signInWithPasskeyOp } from '#/modules/auth/flows/passkeys/operations/sign-in-with-passkey';
import { authPasskeysRoutes } from '#/modules/auth/flows/passkeys/passkeys-routes';

const app = new OpenAPIHono<Env>();

app.openapi(authPasskeysRoutes.issuePasskeyChallenge, async (ctx) => ctx.json(await issuePasskeyChallengeOp(ctx, ctx.req.valid('json')), 200));

app.openapi(authPasskeysRoutes.createPasskey, async (ctx) => {
  const passkey = await createPasskeyOp(ctx, ctx.req.valid('json'));
  return ctx.json(passkey, 201, { Location: `${appConfig.apiAuthUrl}/passkeys/${passkey.id}` });
});

app.openapi(authPasskeysRoutes.deletePasskey, async (ctx) => {
  await deletePasskeyOp(ctx, ctx.req.valid('param').passkeyId);
  return ctx.body(null, 204);
});

app.openapi(authPasskeysRoutes.signInWithPasskey, async (ctx) => {
  await signInWithPasskeyOp(ctx, ctx.req.valid('json'));
  return ctx.body(null, 204);
});

export const authPasskeysHandlers = app;
