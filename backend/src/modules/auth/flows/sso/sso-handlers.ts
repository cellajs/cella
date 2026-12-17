// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from '#/core/context';
import { issueCookieToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { getSsoEntryOp } from '#/modules/auth/flows/sso/operations/get-sso-entry';
import { finishSso } from '#/modules/auth/flows/sso/operations/sso-callback';
import { sendSsoRecoveryLinkOp } from '#/modules/auth/flows/sso/operations/sso-recovery';
import { startSso } from '#/modules/auth/flows/sso/operations/start-sso';
import { authSsoRoutes } from '#/modules/auth/flows/sso/sso-routes';

const app = new OpenAPIHono<Env>();

app.openapi(authSsoRoutes.getSsoEntry, async (ctx) => ctx.json(await getSsoEntryOp(ctx.req.valid('param').connectionId), 200));

app.openapi(authSsoRoutes.startSsoAddIdentity, async (ctx) => {
  const { user, session } = ctx.var;

  // The federation's callback is a cross-site navigation: this Lax cookie's token names the account.
  // The token serves only while the asking session lives: a sign-out ends an identity add left half-way.
  await issueCookieToken(ctx, { kind: 'sso-add-identity', userId: user.id, email: user.email, createdBy: user.id, sessionId: session.id });

  return ctx.body(null, 204);
});

app.openapi(authSsoRoutes.startSso, (ctx) => startSso(ctx, { connectionId: ctx.req.valid('param').connectionId }));

app.openapi(authSsoRoutes.startSsoFederation, (ctx) => startSso(ctx, { federation: ctx.req.valid('param').federation }));

app.openapi(authSsoRoutes.ssoCallback, (ctx) => finishSso(ctx));

app.openapi(authSsoRoutes.sendSsoRecoveryLink, async (ctx) => ctx.json(await sendSsoRecoveryLinkOp(ctx), 200));

export const authSsoHandlers = app;
