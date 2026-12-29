// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { parseJson } from 'shared/utils/parse-json';
import type { RequestContext } from '#/core/context';
import { type CookieName, getAuthCookie } from '#/modules/auth/core/helpers/cookie';

/** Reads a signed JSON cookie through its schema; a missing, unreadable or off-schema value reads as undefined. */
export function readJsonCookie<T>(ctx: RequestContext, name: CookieName, schema: z.ZodType<T>): T | undefined {
  const content = getAuthCookie(ctx, name);
  if (!content) return undefined;
  return schema.safeParse(parseJson(content)).data;
}
