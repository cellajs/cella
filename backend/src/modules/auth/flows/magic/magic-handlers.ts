// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from '#/core/context';
import { registerLinkOpener } from '#/modules/auth/core/tokens/operations/open-link-token';
import { authMagicLinkRoutes } from '#/modules/auth/flows/magic/magic-routes';
import { confirmMagicLinkOp } from '#/modules/auth/flows/magic/operations/confirm-magic-link';
import { getPendingMagicLinkOp } from '#/modules/auth/flows/magic/operations/get-pending-magic-link';
import { openMagicLink } from '#/modules/auth/flows/magic/operations/open-magic-link';
import { sendMagicLinkOp } from '#/modules/auth/flows/magic/operations/send-magic-link';

registerLinkOpener('magic', openMagicLink);

const app = new OpenAPIHono<Env>();

app.openapi(authMagicLinkRoutes.sendMagicLink, async (ctx) => {
  const { email, redirectPath } = ctx.req.valid('json');
  await sendMagicLinkOp(ctx, { email, redirectPath });
  return ctx.body(null, 204);
});

app.openapi(authMagicLinkRoutes.getPendingMagicLink, async (ctx) => ctx.json(await getPendingMagicLinkOp(ctx), 200, { 'Cache-Control': 'no-store' }));

app.openapi(authMagicLinkRoutes.confirmMagicLink, (ctx) => confirmMagicLinkOp(ctx));

export const authMagicLinkHandlers = app;
