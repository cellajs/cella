// review status:unreviewed

import type { z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { type CookieName, getAuthCookie } from '#/modules/auth/core/general/helpers/cookie';

/** Reads a signed JSON cookie through its schema; a missing, unreadable or off-schema value reads as undefined. */
export const readJsonCookie = <T>(ctx: Context, name: CookieName, schema: z.ZodType<T>): T | undefined => {
  const content = getAuthCookie(ctx, name);
  if (!content) return undefined;

  try {
    const parsed = schema.safeParse(JSON.parse(content));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
};
