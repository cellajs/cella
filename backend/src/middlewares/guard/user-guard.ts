// review:unreviewed

import { pageHiddenHeader } from 'shared/embedded-session';
import { AppError } from '#/core/app-error';
import type { RequestContext } from '#/core/context';
import { xMiddleware } from '#/core/x-middleware';
import { baseDb } from '#/db/db';
import { sessionMemberships, setAdmittedUserActor } from '#/middlewares/guard/admitted-bindings';
import { loadMemberships } from '#/middlewares/guard/membership-cache';
import { updateLastSeenAt } from '#/middlewares/update-last-seen';
import {
  asksForEmbeddedSession,
  deleteAuthCookie,
  findStepUp,
  getAuthCookie,
  resolveSession,
  type SessionFacts,
  type StepUpMethod,
} from '#/modules/auth/core';
import { isSystemAdminAddress } from '#/utils/system-admin-address';

/**
 * The system role needs a second factor this session proved, within the step-up window for a non-`GET` request.
 * @returns What the user can offer to step up (`enroll` alone without a factor), or null when the role counts.
 */
const systemRoleStepUpMethods = async (ctx: RequestContext, session: SessionFacts): Promise<StepUpMethod[] | null> => {
  const kind = ctx.req.method === 'GET' ? 'system' : 'factor';
  const { steppedUp, methods } = await findStepUp({ var: { session, stepUpCookie: ctx.var.stepUpCookie } }, kind);
  return steppedUp ? null : methods;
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
    const { session, user, hasSystemRole, bindingsVersion, connectionOrganizationId } = await resolveSession(ctx).catch((err: unknown) => {
      // Clear rejected session cookies; keep embedded browser keys (shared across frames).
      if (!asksForEmbeddedSession(ctx) && err instanceof AppError && err.status === 401) deleteAuthCookie(ctx, 'session');
      throw err;
    });
    // An embedded session reaches only its connection's tenant and never holds the system role.
    const embedded = session.authMethod === 'lti';

    ctx.set('user', user);
    ctx.set('session', session);
    ctx.set('proof', { type: 'session', id: session.id });
    ctx.set('stepUpCookie', getAuthCookie(ctx, 'session-step-up'));
    const stepUpMethods = !embedded && hasSystemRole && isSystemAdminAddress(ctx) ? await systemRoleStepUpMethods(ctx, session) : undefined;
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
    await setAdmittedUserActor(ctx, actor, sessionMemberships(held, { authMethod: session.authMethod, connectionOrganizationId }));

    if (ctx.req.method === 'GET' && !ctx.req.header(pageHiddenHeader)) updateLastSeenAt(user.id);

    await next();
  },
);
