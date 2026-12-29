// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from '#/core/context';
import { createTotpOp } from '#/modules/auth/flows/totps/operations/create-totp';
import { deleteTotpOp } from '#/modules/auth/flows/totps/operations/delete-totp';
import { generateTotpKeyOp } from '#/modules/auth/flows/totps/operations/generate-totp-key';
import { signInWithTotpOp } from '#/modules/auth/flows/totps/operations/sign-in-with-totp';
import { authTotpsRoutes } from '#/modules/auth/flows/totps/totps-routes';

const app = new OpenAPIHono<Env>();

app.openapi(authTotpsRoutes.generateTotpKey, async (ctx) => ctx.json(await generateTotpKeyOp(ctx), 200));

app.openapi(authTotpsRoutes.createTotp, async (ctx) => {
  await createTotpOp(ctx, ctx.req.valid('json').code);
  return ctx.body(null, 201);
});

// Returns 204 even without an authenticator app.
app.openapi(authTotpsRoutes.deleteTotp, async (ctx) => {
  await deleteTotpOp(ctx);
  return ctx.body(null, 204);
});

app.openapi(authTotpsRoutes.signInWithTotp, async (ctx) => {
  await signInWithTotpOp(ctx, ctx.req.valid('json').code);
  return ctx.body(null, 204);
});

export const authTotpsHandlers = app;
