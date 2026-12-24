// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from '#/core/context';
import { deleteAuthCookie } from '#/modules/auth/core';
import { meRoutes } from '#/modules/me/me-routes';
import { deleteAuthorizedAppOp } from '#/modules/me/operations/delete-authorized-app';
import { getMeOp } from '#/modules/me/operations/get-me';
import { getUploadTokenOp } from '#/modules/me/operations/get-upload-token';
import { leaveMembershipOp } from '#/modules/me/operations/leave-membership';
import { listAuthorizedAppsOp } from '#/modules/me/operations/list-authorized-apps';
import { listMyInvitationsOp } from '#/modules/me/operations/list-my-invitations';
import { updateMeOp } from '#/modules/me/operations/update-me';
import { toMembershipBase } from '#/modules/memberships/helpers/select';
import { acceptInvitationOp, declineInvitationOp } from '#/modules/memberships/operations/decide-invitation';
import { deleteAccounts } from '#/modules/user/operations/delete-accounts';
import { readListPage, sliceOf } from '#/utils/list-page';
import { log } from '#/utils/logger';

const app = new OpenAPIHono<Env>();

app.openapi(meRoutes.getMe, async (ctx) => ctx.json(await getMeOp(ctx), 200));

app.openapi(meRoutes.listMyInvitations, async (ctx) => {
  const invitations = await listMyInvitationsOp(ctx);
  return ctx.json(await readListPage(ctx, ctx.req.valid('query'), async (page) => sliceOf(invitations, page)), 200);
});

app.openapi(meRoutes.acceptInvitation, async (ctx) => {
  return ctx.json(await acceptInvitationOp(ctx, ctx.req.valid('param').invitationId), 200);
});

app.openapi(meRoutes.declineInvitation, async (ctx) => {
  return ctx.json(await declineInvitationOp(ctx, ctx.req.valid('param').invitationId), 200);
});

app.openapi(meRoutes.updateMe, async (ctx) => ctx.json(await updateMeOp(ctx, ctx.req.valid('json')), 200));

app.openapi(meRoutes.deleteMe, async (ctx) => {
  const user = ctx.var.user;
  await deleteAccounts(ctx, { userIds: [user.id] });
  deleteAuthCookie(ctx, 'session');
  log.info('User deleted');

  return ctx.body(null, 204);
});

app.openapi(meRoutes.leaveMembership, async (ctx) => {
  const { channelType, channelId } = ctx.req.valid('json');
  await leaveMembershipOp(ctx, channelType, channelId);
  return ctx.body(null, 204);
});

app.openapi(meRoutes.getUploadToken, async (ctx) => {
  // Signed upload params are a secret for minutes: no cache keeps them (RFC 9111 §5.2.2.5).
  return ctx.json(await getUploadTokenOp(ctx, ctx.req.valid('query')), 200, { 'Cache-Control': 'no-store' });
});

app.openapi(meRoutes.listMyMemberships, async (ctx) => {
  const memberships = ctx.var.memberships.map(toMembershipBase);
  return ctx.json(await readListPage(ctx, ctx.req.valid('query'), async (page) => sliceOf(memberships, page)), 200);
});

app.openapi(meRoutes.listAuthorizedApps, async (ctx) => {
  const authorizedApps = await listAuthorizedAppsOp(ctx);
  return ctx.json(await readListPage(ctx, ctx.req.valid('query'), async (page) => sliceOf(authorizedApps, page)), 200);
});

app.openapi(meRoutes.deleteAuthorizedApp, async (ctx) => {
  await deleteAuthorizedAppOp(ctx, ctx.req.valid('param').authorizedAppId);
  return ctx.body(null, 204);
});

export const meHandlers = app;
