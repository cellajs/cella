import { AppError } from '#/core/error';
import { xMiddleware } from '#/core/x-middleware';
import type { AuthStrategy } from '#/modules/auth/core';

/**
 * The sign-in methods of an account without a proven address: an anonymous one, and one an LTI launch made, which
 * signs in by launch alone. Neither may bind, mail or create anything beyond its memberships.
 */
const unprovenStrategies = new Set<AuthStrategy | null | undefined>(['anonymous', 'lti']);

/**
 * Refuses a session of an account without a proven address (`unprovenStrategies`). No route lists it: `createXRoute`
 * places it after the first guard of every route that binds the session to no tenant and does not admit one
 * (`xAnonymous`). A new user-level route keeps such sessions out until it says otherwise.
 */
export const anonymousGuard = xMiddleware({ functionName: 'anonymousGuard', errors: [403], requires: ['actor'] }, async (ctx, next) => {
  const { actor } = ctx.var;
  if (actor.kind === 'user' && unprovenStrategies.has(actor.authStrategy)) throw new AppError(403, 'anonymous_session_restricted', 'warn');
  await next();
});
