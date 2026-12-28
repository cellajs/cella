// review:unreviewed

import { AppError } from '#/core/app-error';
import { xMiddleware } from '#/core/x-middleware';
import type { AuthMethod } from '#/modules/auth/core';

/** These sign-ins prove no address, and an unrecorded one (null) says nothing: such an account may not bind, email or create anything beyond its memberships. */
const unprovenMethods = new Set<AuthMethod | null>(['anonymous', 'lti', null]);

/** `createXRoute` runs it after the first guard of every route bound to no tenant that does not set `xAnonymous`. */
export const anonymousGuard = xMiddleware({ functionName: 'anonymousGuard', errors: [403], requires: ['actor'] }, async (ctx, next) => {
  const { actor } = ctx.var;
  if (actor.kind === 'user' && unprovenMethods.has(actor.authMethod)) throw new AppError(403, 'anonymous_session_restricted', 'warn');
  await next();
});
