import { Hono } from 'hono';
import { safeEqual } from 'shared/utils/safe-equal';
import type { Env } from '#/core/context';
import { AppError } from '#/core/error';
import { serviceSecret } from '#/env';
import { materializeDescriptionOp } from '#/modules/yjs/operations/materialize-description';
import { yjsMaterializeBodySchema } from '#/modules/yjs/yjs-schema';

/**
 * The Yjs relay's routes, mounted on the internal listener only (lib/listeners.ts): the public API has no path to
 * them. Every call carries the relay's own secret, which authenticates the relay and signs nothing.
 */
const app = new Hono<Env>();

/**
 * Persists a compacted collaborative document to its entity. Refusals are `AppError`s as on every route, and the relay
 * reads the status: 410, the entity is gone; 409, the window lacks an outside write. A document too large (413) or
 * nested too deep (400 `nested_too_deep`) is one the entity never takes as it stands: the relay tells its editors.
 */
app.post('/materialize', async (ctx) => {
  const secret = ctx.req.header('x-yjs-relay-secret');
  if (!secret || !safeEqual(secret, serviceSecret('YJS_RELAY_SECRET'))) {
    throw new AppError(401, 'unauthorized', 'warn', { meta: { reason: 'Relay secret missing or wrong' } });
  }

  const parsed = yjsMaterializeBodySchema.safeParse(await ctx.req.json().catch(() => null));
  if (!parsed.success) {
    if (parsed.error.issues.some((issue) => issue.path[0] === 'description' && issue.code === 'too_big')) {
      throw new AppError(413, 'body_too_large', 'warn', { meta: { reason: 'Description too long' } });
    }
    throw new AppError(400, 'invalid_request', 'warn', { meta: { reason: 'Invalid body' } });
  }

  const { sanitized } = await materializeDescriptionOp(parsed.data);
  return ctx.json({ success: true, sanitized }, 200);
});

export const yjsInternalHandlers = app;
