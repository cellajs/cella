import type { MiddlewareHandler } from 'hono';
import { type AccessScope, accessScopes } from 'shared';
import type { Env } from '#/core/context';
import { AppError } from '#/core/error';

/**
 * Refuses a scoped API key or access token whose scopes cover none of the route's: its `xScope`, any one of a list, or
 * the scope its `xTool` names. `createXRoute` runs it after the guard that sets the actor on every route a key or token
 * reaches. A session is never narrowed (`scopes: null`). The engine still checks each entity type a handler touches.
 * @throws AppError 403 `forbidden` with `reason: 'insufficient_scope'` and the route's `scope`, before any row is read.
 */
export const scopeGate =
  (scopes: readonly AccessScope[]): MiddlewareHandler<Env> =>
  async (ctx, next) => {
    const held = ctx.var.actor.scopes;
    if (held && !scopes.some((scope) => accessScopes.covers(held, scope))) {
      throw new AppError(403, 'forbidden', 'warn', { meta: { reason: 'insufficient_scope', scope: scopes.join(' ') } });
    }
    await next();
  };
