// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import { AppError } from '#/core/app-error';
import type { Env } from '#/core/context';
import { hasPushSubscription, updatePushSubscription } from '#/modules/auth/core';
import { pushRoutes } from '#/modules/push/push-routes';
import { getVapidPublicKey } from '#/modules/push/push-sender';

const app = new OpenAPIHono<Env>();

app.openapi(pushRoutes.getPushVapid, async (ctx) => {
  const { user, session } = ctx.var;
  const subscribed = await hasPushSubscription(ctx, { userId: user.id, sessionId: session.id });
  return ctx.json({ publicKey: getVapidPublicKey(), subscribed }, 200);
});

app.openapi(pushRoutes.createPushSubscription, async (ctx) => {
  const { user, session } = ctx.var;
  const stored = await updatePushSubscription(ctx, { userId: user.id, sessionId: session.id, subscription: ctx.req.valid('json') });
  if (!stored) throw new AppError(403, 'forbidden', 'warn');
  return ctx.body(null, 204);
});

app.openapi(pushRoutes.removePushSubscription, async (ctx) => {
  const { user, session } = ctx.var;
  await updatePushSubscription(ctx, { userId: user.id, sessionId: session.id, subscription: null });
  return ctx.body(null, 204);
});

export const pushHandlers = app;
