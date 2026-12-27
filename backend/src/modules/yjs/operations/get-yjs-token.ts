// review:unreviewed

import type { z } from '@hono/zod-openapi';
import type { OrgContext, UserContext } from '#/core/context';
import { issueYjsToken } from '#/modules/yjs/helpers/issue-yjs-token';
import { authorizeYjsEditor } from '#/modules/yjs/operations/authorize-yjs-editor';
import type { yjsTokenQuerySchema } from '#/modules/yjs/yjs-schema';

/** Signs a Yjs token for an entity the caller may edit. The relay trusts every claim: none comes from the query. */
export async function getYjsTokenOp(ctx: UserContext & OrgContext, params: z.infer<typeof yjsTokenQuerySchema>) {
  const doc = await authorizeYjsEditor(ctx, params);
  return { token: issueYjsToken({ userId: ctx.var.user.id, ...doc }) };
}
