// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from '#/core/context';
import { authAccountRoutes } from '#/modules/auth/account/account-routes';
import { deleteMyEmailOp, deleteMyIdentityOp } from '#/modules/auth/account/operations/delete-my-identity';
import { deleteUserFactorOp } from '#/modules/auth/account/operations/delete-user-factor';
import { deleteUserIdentitiesOp } from '#/modules/auth/account/operations/delete-user-identities';
import { getMyAuthOp } from '#/modules/auth/account/operations/get-my-auth';
import { revokeMySessionsOp } from '#/modules/auth/account/operations/revoke-my-sessions';
import { revokeUserSessionsOp } from '#/modules/auth/account/operations/revoke-user-sessions';
import { toggleMfaOp } from '#/modules/auth/account/operations/toggle-mfa';
import { deleteAuthCookie } from '#/modules/auth/core/general/helpers/cookie';

const app = new OpenAPIHono<Env>();

app.openapi(authAccountRoutes.getMyAuth, async (ctx) => ctx.json(await getMyAuthOp(ctx), 200));

app.openapi(authAccountRoutes.toggleMfa, async (ctx) => ctx.json(await toggleMfaOp(ctx, ctx.req.valid('json').mfaRequired), 200));

app.openapi(authAccountRoutes.revokeMySessions, async (ctx) => {
  const { ids } = ctx.req.valid('json');
  const { results, rejectedIds, signedOut } = await revokeMySessionsOp(ctx, ids);
  if (signedOut) deleteAuthCookie(ctx, 'session');
  return ctx.json({ results, rejectedIds }, 200);
});

app.openapi(authAccountRoutes.revokeUserSessions, async (ctx) => ctx.json(await revokeUserSessionsOp(ctx, ctx.req.valid('param').userId), 200));

app.openapi(authAccountRoutes.deleteUserFactor, async (ctx) => {
  const { userId, factor } = ctx.req.valid('param');
  return ctx.json(await deleteUserFactorOp(ctx, userId, factor), 200);
});

app.openapi(authAccountRoutes.deleteMyIdentity, async (ctx) => {
  await deleteMyIdentityOp(ctx, ctx.req.valid('param').identityId);
  return ctx.body(null, 204);
});

app.openapi(authAccountRoutes.deleteMyEmail, async (ctx) => {
  await deleteMyEmailOp(ctx, ctx.req.valid('param').emailId);
  return ctx.body(null, 204);
});

app.openapi(authAccountRoutes.deleteUserIdentities, async (ctx) => ctx.json(await deleteUserIdentitiesOp(ctx, ctx.req.valid('param').userId), 200));

export const authAccountHandlers = app;
