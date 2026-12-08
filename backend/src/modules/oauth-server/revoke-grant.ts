import type { DbContext } from '#/core/context';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { deleteGrant, deleteGrantWithTokens } from '#/modules/oauth-server/oauth-server-queries';

interface RevokeGrantOpts {
  grantId: string;
  /** False when the provider deletes the grant's tokens itself. */
  withTokens?: boolean;
}

/** Deletes a grant: its access tokens stop at their next request in every process. */
export async function revokeGrant(ctx: DbContext, { grantId, withTokens = true }: RevokeGrantOpts): Promise<void> {
  const accountId = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    return withTokens ? deleteGrantWithTokens(txCtx, { grantId }) : deleteGrant(txCtx, { grantId });
  });
  if (accountId) invalidateCache.grant(accountId, grantId);
}
