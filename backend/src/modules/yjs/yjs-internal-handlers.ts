// review:unreviewed

import { Hono } from 'hono';
import type { Env } from '#/core/context';
import { AppError } from '#/core/error';
import { serviceSecret } from '#/env';
import { materializeDescriptionOp } from '#/modules/yjs/operations/materialize-description';
import { yjsMaterializeBodySchema } from '#/modules/yjs/yjs-schema';
import { safeEqual } from '#/utils/safe-equal';

/** The Yjs relay's routes, mounted on the internal listener only: the public API has no path to them. */
const app = new Hono<Env>();

/** Materializes the merged document into its entity; a 413 or 400 `nested_too_deep` refuses it until its content changes. */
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
