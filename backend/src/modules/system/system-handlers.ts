// review status:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from '#/core/context';
import { countLiveSystemInvitations } from '#/modules/auth/core';
import { deleteUsersOp } from '#/modules/system/operations/delete-users';
import { inviteUsersOp } from '#/modules/system/operations/invite-users';
import { joinOrganizationOp } from '#/modules/system/operations/join-organization';
import { sendNewsletterOp } from '#/modules/system/operations/send-newsletter';
import { updateUserOp } from '#/modules/system/operations/update-user';
import { systemRoutes } from '#/modules/system/system-routes';
import '#/modules/system/system-listeners';

const app = new OpenAPIHono<Env>();

app.openapi(systemRoutes.inviteUsers, async (ctx) => ctx.json(await inviteUsersOp(ctx, ctx.req.valid('json').emails), 200));

app.openapi(systemRoutes.countSystemInvitations, async (ctx) => {
  const count = await countLiveSystemInvitations(ctx);
  return ctx.json({ count }, 200);
});

app.openapi(systemRoutes.batchDeleteUsers, async (ctx) => ctx.json(await deleteUsersOp(ctx, ctx.req.valid('json').ids), 200));

app.openapi(systemRoutes.updateUser, async (ctx) => ctx.json(await updateUserOp(ctx, ctx.req.valid('param').userId, ctx.req.valid('json')), 200));

app.openapi(systemRoutes.sendNewsletter, async (ctx) => {
  await sendNewsletterOp(ctx, { ...ctx.req.valid('json'), toSelf: ctx.req.valid('query').toSelf });
  return ctx.body(null, 204);
});

app.openapi(systemRoutes.joinOrganization, async (ctx) => ctx.json(await joinOrganizationOp(ctx, ctx.req.valid('json').organizationId), 200));

export const systemHandlers = app;
