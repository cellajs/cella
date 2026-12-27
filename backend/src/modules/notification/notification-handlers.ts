// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import type { Env } from '#/core/context';
import '#/modules/notification/notification-listeners';
import { notificationRoutes } from '#/modules/notification/notification-routes';
import { listNotificationsOp } from '#/modules/notification/operations/list-notifications';
import { markNotificationsReadOp } from '#/modules/notification/operations/mark-notifications-read';
import { getNotificationPreferencesOp, updateNotificationPreferencesOp } from '#/modules/notification/operations/preferences';
import { setEmailCategoryOp } from '#/modules/notification/operations/set-email-category';
import { readListPage } from '#/utils/list-page';

const app = new OpenAPIHono<Env>();

app.openapi(notificationRoutes.listNotifications, async (ctx) => {
  const query = ctx.req.valid('query');
  return ctx.json(await readListPage(ctx, query, (page) => listNotificationsOp(ctx, { unreadOnly: query.unread, ...page })), 200);
});

app.openapi(notificationRoutes.markNotificationsRead, async (ctx) => ctx.json(await markNotificationsReadOp(ctx, ctx.req.valid('json')), 200));

app.openapi(notificationRoutes.getNotificationPreferences, async (ctx) => ctx.json(await getNotificationPreferencesOp(ctx), 200));

app.openapi(notificationRoutes.updateNotificationPreferences, async (ctx) =>
  ctx.json(await updateNotificationPreferencesOp(ctx, ctx.req.valid('json')), 200),
);

app.openapi(notificationRoutes.openUnsubscribeLink, async (ctx) => {
  const { user, category, token } = ctx.req.valid('query');
  const page = new URL('/auth/unsubscribe', appConfig.frontendUrl);
  page.search = new URLSearchParams({ user, category, token }).toString();
  return ctx.redirect(page, 302);
});

app.openapi(notificationRoutes.unsubscribeNotifications, async (ctx) => {
  const { user, category, token } = ctx.req.valid('query');
  await setEmailCategoryOp(ctx, { userId: user, category, token, enabled: false });
  return ctx.body(null, 204);
});

app.openapi(notificationRoutes.resubscribeNotifications, async (ctx) => {
  const { user, category, token } = ctx.req.valid('query');
  await setEmailCategoryOp(ctx, { userId: user, category, token, enabled: true });
  return ctx.body(null, 204);
});

export const notificationHandlers = app;
