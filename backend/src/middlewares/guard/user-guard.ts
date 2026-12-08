import type { Context } from 'hono';
import type { Env } from '#/core/context';
import { xMiddleware } from '#/core/x-middleware';
import { baseDb } from '#/db/db';
import { sessionMemberships, setAdmittedUserActor } from '#/middlewares/guard/admitted-bindings';
import { loadMemberships } from '#/middlewares/guard/membership-cache';
import { updateLastSeenAt } from '#/middlewares/update-last-seen';
import { countingFactorMethods, getAuthCookie, readStepUp, resolveSession, type StepUpMethod } from '#/modules/auth/core';
import { isSystemAccessAllowed } from '#/utils/system-access';

/**
 * The system role needs a second factor, and a non-`GET` request needs it proven within the step-up window.
 * @returns What the user can offer to step up (`enroll` alone without a factor), or null when the role counts.
 */
const withheldSystemRole = async (ctx: Context<Env>): Promise<StepUpMethod[] | null> => {
  const { steppedUp, methods } = await readStepUp(ctx, 'factor');
  if (!countingFactorMethods().some((factor) => methods.includes(factor))) return methods.filter((method) => method === 'enroll');
  return ctx.req.method === 'GET' || steppedUp ? null : methods;
};

/** Sets the session's user as actor, with memberships only in the tenants that serve the session now. */
export const userGuard = xMiddleware(
  {
    functionName: 'userGuard',
    type: 'x-guard',
    errors: [401],
    security: [{ cookieAuth: [] }],
    provides: ['actor', 'session'],
    name: 'User',
    description: 'Only a signed-in session works here, no API key or access token. The request acts as that user.',
  },
  async (ctx, next) => {
    // A refused cookie is deleted, so the browser stops presenting it.
    const { session, user, hasSystemRole, bindingsVersion, connectionTenantId } = await resolveSession(ctx, { clearOnError: true });
    // An embedded session reaches only its connection's tenant and never holds the system role.
    const embedded = session.authStrategy === 'lti';

    ctx.set('user', user);
    ctx.set('session', session);
    ctx.set('proof', { type: 'session', id: session.id });
    ctx.set('stepUpCookie', getAuthCookie(ctx, 'session-step-up'));
    const withheld = !embedded && hasSystemRole && isSystemAccessAllowed(ctx) ? await withheldSystemRole(ctx) : undefined;
    ctx.set('isSystemAdmin', withheld === null);
    if (withheld) ctx.set('withheldSystemRole', withheld);
    ctx.set('db', baseDb);

    const held = await loadMemberships(user.id, bindingsVersion);
    const actor = {
      kind: 'user' as const,
      id: user.id,
      bindings: [],
      scopes: null,
      authStrategy: session.authStrategy,
      connectionId: session.connectionId,
    };
    await setAdmittedUserActor(ctx, actor, sessionMemberships(held, { authStrategy: session.authStrategy, connectionTenantId }));

    if (ctx.req.method === 'GET') updateLastSeenAt(user.id);

    await next();
  },
);
