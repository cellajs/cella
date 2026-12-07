import type { Context } from 'hono';
import type { Env } from '#/core/context';
import { xMiddleware } from '#/core/x-middleware';
import { baseDb } from '#/db/db';
import { sessionMemberships, setAdmittedUserActor } from '#/middlewares/guard/admitted-bindings';
import { loadMemberships } from '#/middlewares/guard/membership-cache';
import { updateLastSeenAt } from '#/middlewares/update-last-seen';
import { getAuthCookie, readStepUp, resolveSession, type StepUpMethod } from '#/modules/auth/core';
import { isSystemAccessAllowed } from '#/utils/system-access';

const factorMethods: readonly StepUpMethod[] = ['passkey', 'totp'];

/**
 * What withholds the system role from this request: an account that holds no second factor has no system power, and a
 * request that is not a `GET` needs that factor proven within the step-up window.
 * @returns What the user can offer to step up (`enroll` alone without a factor), or null when the role counts.
 */
const withheldSystemRole = async (ctx: Context<Env>): Promise<StepUpMethod[] | null> => {
  const { steppedUp, methods } = await readStepUp(ctx, 'factor');
  if (!methods.some((method) => factorMethods.includes(method))) return methods.filter((method) => method === 'enroll');
  return ctx.req.method === 'GET' || steppedUp ? null : methods;
};

/**
 * Authenticates the session and sets user, session facts, memberships and base db context: the session comes from the
 * session cache or one read shared by the requests presenting it, the memberships from the cache at its bindings
 * version. Only the memberships of a tenant that serves the session now count (`setAdmittedUserActor`), and an embedded
 * (`lti`) session holds only those in its connection's tenant (`sessionMemberships`) and never acts as system admin.
 * Any other session acts with the system role only as {@link withheldSystemRole} allows.
 */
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
    // A platform reaches only the tenant that trusts it, with no system role.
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
