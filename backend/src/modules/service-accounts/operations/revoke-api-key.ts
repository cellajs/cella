// review:unreviewed

import { AppError } from '#/core/app-error';
import type { OrgContext, UserContext } from '#/core/context';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { withActorRef } from '#/modules/actors/actor-refs';
import { getManagedServiceAccount } from '#/modules/service-accounts/operations/get-managed-service-account';
import { revokeApiKey } from '#/modules/service-accounts/service-accounts-queries';
import { log } from '#/utils/logger';

/** Revokes a key but keeps its row; its tokens stop at the commit, the API key within 10 seconds in every process. */
export async function revokeApiKeyOp(ctx: UserContext & OrgContext, serviceAccountId: string, keyId: string) {
  const { account } = await getManagedServiceAccount(ctx, serviceAccountId);
  const revoked = await revokeApiKey(ctx, { actorId: account.id, id: keyId, revokedBy: ctx.var.actor.id });
  if (!revoked) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'apiKey' } });
  invalidateCache.serviceAccount(account);
  log.info('ApiKey revoked', { keyId, serviceAccountId: account.id });
  return withActorRef(ctx, revoked);
}
