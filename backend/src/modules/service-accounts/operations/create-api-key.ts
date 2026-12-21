// review:unreviewed

import type { z } from '@hono/zod-openapi';
import type { OrgContext, UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { withActorRef } from '#/modules/actors/actor-refs';
import { getManagedServiceAccount } from '#/modules/service-accounts/operations/get-managed-service-account';
import { issueApiKey } from '#/modules/service-accounts/operations/issue-api-key';
import { countActiveApiKeys, scheduleApiKeyExpiry } from '#/modules/service-accounts/service-accounts-queries';
import type { ApiKeyInput, createApiKeyBodySchema } from '#/modules/service-accounts/service-accounts-schema';
import { lockTenantQuota } from '#/modules/tenants/quota-lock';
import { requireTenantQuota } from '#/modules/tenants/tenant-restrictions';
import { isoDateIn } from '#/utils/iso-date';
import { log } from '#/utils/logger';
import { TimeSpan } from '#/utils/time-span';

/**
 * Issues a key; with `rollFrom`, a successor while the predecessor keeps working for the overlap window.
 * The plaintext is in the response once and nowhere else.
 */
export async function createApiKeyOp(ctx: UserContext & OrgContext, serviceAccountId: string, input: z.infer<typeof createApiKeyBodySchema>) {
  const { tenantId } = ctx.var;
  const { account } = await getManagedServiceAccount(ctx, serviceAccountId);

  // One transaction: a bad `rollFrom` never leaves an active key whose plaintext nobody received.
  const { apiKey, secret } = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    // Locked before the count: two creates in one tenant count one after the other.
    await lockTenantQuota(txCtx, { tenantId, key: 'apiKey' });
    requireTenantQuota(ctx, 'apiKey', await countActiveApiKeys(txCtx, { tenantId }));
    if (!('rollFrom' in input)) return issueApiKey(txCtx, { account, createdBy: ctx.var.actor.id, key: input });

    const overlapEnd = isoDateIn(new TimeSpan(input.rollOverlapDays, 'd'));
    const rolled = await scheduleApiKeyExpiry(txCtx, { actorId: account.id, id: input.rollFrom, expiresAt: overlapEnd });
    if (!rolled) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'apiKey' } });
    log.info('ApiKey rolled', { from: input.rollFrom, overlapEnd });
    const key: ApiKeyInput = { name: input.name, scopes: rolled.scopes, expiresAt: rolled.expiresAt ?? undefined };
    return issueApiKey(txCtx, { account, createdBy: ctx.var.actor.id, key });
  });
  invalidateCache.serviceAccount(account);

  log.info('ApiKey issued', { keyId: apiKey.id, serviceAccountId: account.id });
  return { ...(await withActorRef(ctx, apiKey)), secret };
}
