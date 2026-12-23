// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from '#/core/context';
import { membershipRoutes } from '#/modules/memberships/memberships-routes';
import { batchDeleteMembersOp } from '#/modules/memberships/operations/batch-delete-members';
import { checkMemberInviteOp } from '#/modules/memberships/operations/check-member-invite';
import { deleteInvitationOp } from '#/modules/memberships/operations/delete-invitation';
import { inviteMembersOp } from '#/modules/memberships/operations/invite-members';
import { listInvitationsOp } from '#/modules/memberships/operations/list-invitations';
import { listMembersOp } from '#/modules/memberships/operations/list-members';
import { resendInvitationOp } from '#/modules/memberships/operations/resend-invitation';
import { updateMembershipOp } from '#/modules/memberships/operations/update-membership';
import { readListPage } from '#/utils/list-page';

const app = new OpenAPIHono<Env>();

app.openapi(membershipRoutes.inviteMembers, async (ctx) => {
  const { emails, role } = ctx.req.valid('json');
  return ctx.json(await inviteMembersOp(ctx, { emails, role, ...ctx.req.valid('query') }), 200);
});

app.openapi(membershipRoutes.checkMemberInvite, async (ctx) => {
  const { emails } = ctx.req.valid('json');
  return ctx.json(await checkMemberInviteOp(ctx, { emails, ...ctx.req.valid('query') }), 200);
});

app.openapi(membershipRoutes.batchDeleteMembers, async (ctx) => {
  const { ids } = ctx.req.valid('json');
  return ctx.json(await batchDeleteMembersOp(ctx, { userIds: ids, ...ctx.req.valid('query') }), 200);
});

app.openapi(membershipRoutes.updateMembership, async (ctx) => {
  return ctx.json(await updateMembershipOp(ctx, ctx.req.valid('param').membershipId, ctx.req.valid('json')), 200);
});

app.openapi(membershipRoutes.listMembers, async (ctx) => {
  const query = ctx.req.valid('query');
  return ctx.json(await readListPage(ctx, query, (page) => listMembersOp(ctx, query, page)), 200);
});

app.openapi(membershipRoutes.listInvitations, async (ctx) => {
  const query = ctx.req.valid('query');
  return ctx.json(await readListPage(ctx, query, (page) => listInvitationsOp(ctx, query, page)), 200);
});

app.openapi(membershipRoutes.resendInvitation, async (ctx) => {
  await resendInvitationOp(ctx, ctx.req.valid('param').invitationId);
  return ctx.body(null, 204);
});

app.openapi(membershipRoutes.deleteInvitation, async (ctx) => {
  await deleteInvitationOp(ctx, ctx.req.valid('param').invitationId);
  return ctx.body(null, 204);
});

export const membershipHandlers = app;
