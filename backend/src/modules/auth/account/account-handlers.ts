// review status:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from '#/core/context';
import { authAccountRoutes } from '#/modules/auth/account/account-routes';
import { getMyAuthOp } from '#/modules/auth/account/operations/get-my-auth';
import { removeMyEmailOp, removeMyIdentityOp } from '#/modules/auth/account/operations/remove-my-identity';
import { removeUserFactorOp } from '#/modules/auth/account/operations/remove-user-factor';
import { removeUserIdentitiesOp } from '#/modules/auth/account/operations/remove-user-identities';
import { revokeMySessionsOp } from '#/modules/auth/account/operations/revoke-my-sessions';
import { revokeUserSessionsOp } from '#/modules/auth/account/operations/revoke-user-sessions';
import { toggleMfaOp } from '#/modules/auth/account/operations/toggle-mfa';
import { deleteAuthCookie } from '#/modules/auth/core/general/helpers/cookie';

const app = new OpenAPIHono<Env>();

app.openapi(authAccountRoutes.getMyAuth, async (ctx) => ctx.json(await getMyAuthOp(ctx), 200));

app.openapi(authAccountRoutes.toggleMfa, async (ctx) => ctx.json(await toggleMfaOp(ctx, ctx.req.valid('json').mfaRequired), 200));

app.openapi(authAccountRoutes.revokeMySessions, async (ctx) => {
  const { ids } = ctx.req.valid('json');
  const { results, refusedIds, signedOut } = await revokeMySessionsOp(ctx, ids);
  if (signedOut) deleteAuthCookie(ctx, 'session');
  return ctx.json({ results, refusedIds }, 200);
});

app.openapi(authAccountRoutes.revokeUserSessions, async (ctx) => ctx.json(await revokeUserSessionsOp(ctx, ctx.req.valid('param').userId), 200));

app.openapi(authAccountRoutes.removeUserFactor, async (ctx) => {
  const { userId, factor } = ctx.req.valid('param');
  return ctx.json(await removeUserFactorOp(ctx, userId, factor), 200);
});

app.openapi(authAccountRoutes.removeMyIdentity, async (ctx) => {
  await removeMyIdentityOp(ctx, ctx.req.valid('param').identityId);
  return ctx.body(null, 204);
});

app.openapi(authAccountRoutes.removeMyEmail, async (ctx) => {
  await removeMyEmailOp(ctx, ctx.req.valid('param').emailId);
  return ctx.body(null, 204);
});

app.openapi(authAccountRoutes.removeUserIdentities, async (ctx) => ctx.json(await removeUserIdentitiesOp(ctx, ctx.req.valid('param').userId), 200));

export const authAccountHandlers = app;
