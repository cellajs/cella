// review:unreviewed

import type { DbContext } from '#/core/context';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { deleteGrantWithTokens } from '#/modules/oauth-server/oauth-server-queries';

/** Deletes a grant and its tokens, then invalidates cached guard decisions across processes. */
export async function revokeGrant(ctx: DbContext, { grantId }: { grantId: string }): Promise<void> {
  const accountId = await ctx.var.db.transaction((tx) => deleteGrantWithTokens({ var: { db: tx } }, { grantId }));
  if (accountId) invalidateCache.grant(accountId, grantId);
}
