// review status:unreviewed

import type { RequestContext } from '#/core/context';
import { AppError } from '#/core/error';
import { xMiddleware } from '#/core/x-middleware';
import { baseDb } from '#/db/db';
import { sessionMemberships, setAdmittedUserActor } from '#/middlewares/guard/admitted-bindings';
import { loadMemberships } from '#/middlewares/guard/membership-cache';
import { updateLastSeenAt } from '#/middlewares/update-last-seen';
import {
  asksForEmbeddedSession,
  countingFactorMethods,
  deleteAuthCookie,
  getAuthCookie,
  readStepUp,
  resolveSession,
  type SessionFacts,
  type StepUpMethod,
} from '#/modules/auth/core';
import { isSystemAccessAllowed } from '#/utils/system-access';

/**
 * The system role needs a second factor, and a non-`GET` request needs it proven within the step-up window.
 * @returns What the user can offer to step up (`enroll` alone without a factor), or null when the role counts.
 */
const systemRoleStepUpMethods = async (ctx: RequestContext, session: SessionFacts): Promise<StepUpMethod[] | null> => {
  const { steppedUp, methods } = await readStepUp({ var: { session, stepUpCookie: ctx.var.stepUpCookie } }, 'factor');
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
    const { session, user, hasSystemRole, bindingsVersion, connectionTenantId } = await resolveSession(ctx).catch((err: unknown) => {
      // The browser stops presenting a refused session cookie; an embedded session's browser key serves other frames and stays.
      if (!asksForEmbeddedSession(ctx) && err instanceof AppError && err.status === 401) deleteAuthCookie(ctx, 'session');
      throw err;
    });
    // An embedded session reaches only its connection's tenant and never holds the system role.
    const embedded = session.authMethod === 'lti';

    ctx.set('user', user);
    ctx.set('session', session);
    ctx.set('proof', { type: 'session', id: session.id });
    ctx.set('stepUpCookie', getAuthCookie(ctx, 'session-step-up'));
    const stepUpMethods = !embedded && hasSystemRole && isSystemAccessAllowed(ctx) ? await systemRoleStepUpMethods(ctx, session) : undefined;
    ctx.set('isSystemAdmin', stepUpMethods === null);
    if (stepUpMethods) ctx.set('systemRoleStepUpMethods', stepUpMethods);
    ctx.set('db', baseDb);

    const held = await loadMemberships(user.id, bindingsVersion);
    const actor = {
      kind: 'user' as const,
      id: user.id,
      bindings: [],
      scopes: null,
      authMethod: session.authMethod,
      connectionId: session.connectionId,
    };
    await setAdmittedUserActor(ctx, actor, sessionMemberships(held, { authMethod: session.authMethod, connectionTenantId }));

    if (ctx.req.method === 'GET') updateLastSeenAt(user.id);

    await next();
  },
);
