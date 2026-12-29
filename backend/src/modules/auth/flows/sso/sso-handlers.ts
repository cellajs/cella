// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from '#/core/context';
import { getSsoEntryOp } from '#/modules/auth/flows/sso/operations/get-sso-entry';
import { sendSsoRecoveryLinkOp } from '#/modules/auth/flows/sso/operations/send-sso-recovery-link';
import { ssoCallbackOp } from '#/modules/auth/flows/sso/operations/sso-callback';
import { startSsoFederationOp, startSsoOp } from '#/modules/auth/flows/sso/operations/start-sso';
import { startSsoAddIdentityOp } from '#/modules/auth/flows/sso/operations/start-sso-add-identity';
import { authSsoRoutes } from '#/modules/auth/flows/sso/sso-routes';

const app = new OpenAPIHono<Env>();

app.openapi(authSsoRoutes.getSsoEntry, async (ctx) => ctx.json(await getSsoEntryOp(ctx.req.valid('param').connectionId), 200));

app.openapi(authSsoRoutes.startSso, (ctx) => startSsoOp(ctx, ctx.req.valid('param').connectionId));

app.openapi(authSsoRoutes.startSsoFederation, (ctx) => startSsoFederationOp(ctx, ctx.req.valid('param').federation));

app.openapi(authSsoRoutes.ssoCallback, (ctx) => ssoCallbackOp(ctx));

app.openapi(authSsoRoutes.startSsoAddIdentity, async (ctx) => {
  await startSsoAddIdentityOp(ctx);
  return ctx.body(null, 204);
});

app.openapi(authSsoRoutes.sendSsoRecoveryLink, async (ctx) => ctx.json(await sendSsoRecoveryLinkOp(ctx), 200));

export const authSsoHandlers = app;
