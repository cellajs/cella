import { AppError } from '#/core/error';
import { xMiddleware } from '#/core/x-middleware';
import type { AuthStrategy } from '#/modules/auth/core';

/** These sign-ins prove no address: such an account may not bind, email or create anything beyond its memberships. */
const unprovenStrategies = new Set<AuthStrategy | null | undefined>(['anonymous', 'lti']);

/** `createXRoute` runs it after the first guard of every route bound to no tenant that does not set `xAnonymous`. */
export const anonymousGuard = xMiddleware({ functionName: 'anonymousGuard', errors: [403], requires: ['actor'] }, async (ctx, next) => {
  const { actor } = ctx.var;
  if (actor.kind === 'user' && unprovenStrategies.has(actor.authStrategy)) throw new AppError(403, 'anonymous_session_restricted', 'warn');
  await next();
});
