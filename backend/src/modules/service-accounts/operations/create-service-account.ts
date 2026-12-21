// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { rowToCheck } from 'shared';
import type { OrgContext, UserContext } from '#/core/context';
import { withActorRef } from '#/modules/actors/actor-refs';
import { issueApiKey } from '#/modules/service-accounts/operations/issue-api-key';
import { countActiveApiKeys, countActiveServiceAccounts, insertServiceAccount } from '#/modules/service-accounts/service-accounts-queries';
import type { createServiceAccountBodySchema } from '#/modules/service-accounts/service-accounts-schema';
import { lockTenantQuota } from '#/modules/tenants/quota-lock';
import { requireTenantQuota } from '#/modules/tenants/tenant-restrictions';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { requireRoleAssignment } from '#/permissions/role-assignment';
import { log } from '#/utils/logger';

/** Creates a service account bound in the organization, at a role the creator may assign (`requireRoleAssignment`). */
export async function createServiceAccountOp(ctx: UserContext & OrgContext, input: z.infer<typeof createServiceAccountBodySchema>) {
  const { db, tenantId, organizationId } = ctx.var;
  const creatorId = ctx.var.actor.id;

  const { entity } = await getValidChannel(ctx, organizationId, 'organization', 'update');
  requireRoleAssignment(ctx, { channel: rowToCheck('organization', entity), role: input.role, action: 'update' });

  // Account and first API key commit together: a failed API key insert never leaves an account without one behind.
  const { serviceAccount, apiKey: issued } = await db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    // Locked before the count: two creates in one tenant count one after the other.
    await lockTenantQuota(txCtx, { tenantId, key: 'serviceAccount' });
    requireTenantQuota(ctx, 'serviceAccount', await countActiveServiceAccounts(txCtx, { tenantId }));
    if (input.apiKey) {
      await lockTenantQuota(txCtx, { tenantId, key: 'apiKey' });
      requireTenantQuota(ctx, 'apiKey', await countActiveApiKeys(txCtx, { tenantId }));
    }
    const serviceAccount = await insertServiceAccount(txCtx, {
      values: {
        tenantId,
        name: input.name,
        bindings: [{ channelType: 'organization', channelId: organizationId, organizationId, role: input.role }],
        createdBy: creatorId,
      },
    });
    if (!input.apiKey) return { serviceAccount, apiKey: null };
    const apiKey = await issueApiKey(txCtx, { account: serviceAccount, createdBy: creatorId, key: input.apiKey });
    return { serviceAccount, apiKey };
  });

  log.info('Service account created', { serviceAccountId: serviceAccount.id, withKey: issued !== null });
  // A new account has authenticated nothing yet.
  const created = { ...(await withActorRef(ctx, serviceAccount)), role: input.role, lastSeenAt: null };
  if (!issued) return { serviceAccount: created };
  return { serviceAccount: created, apiKey: { ...(await withActorRef(ctx, issued.apiKey)), secret: issued.secret } };
}
