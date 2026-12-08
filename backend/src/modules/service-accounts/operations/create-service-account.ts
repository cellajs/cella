import { buildSubjectFromEntity } from 'shared';
import type { UserContext } from '#/core/context';
import { withActorRef } from '#/modules/actors/actor-refs';
import { requireKeyIssuer } from '#/modules/service-accounts/operations/get-managed-service-account';
import { issueApiKey } from '#/modules/service-accounts/operations/issue-api-key';
import { countActiveServiceAccounts, insertServiceAccount } from '#/modules/service-accounts/service-accounts-queries';
import type { CreateServiceAccountInput } from '#/modules/service-accounts/service-accounts-schema';
import { requireTenantQuota } from '#/modules/tenants/tenant-restrictions';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { requireRoleAssignment } from '#/permissions/role-assignment';
import { log } from '#/utils/logger';

/**
 * The account's role is capped at the creator's own: never more than they hold. Only humans get here; memberships and
 * provenance of memberships stay theirs.
 */
export async function createServiceAccountOp(ctx: UserContext, input: CreateServiceAccountInput) {
  const { db, tenantId, organizationId } = ctx.var;
  const creatorId = ctx.var.actor.id;

  const { entity } = await getValidChannel(ctx, organizationId, 'organization', 'update');
  requireRoleAssignment(ctx, { subject: buildSubjectFromEntity('organization', entity), role: input.role, action: 'update' });
  if (input.apiKey) requireKeyIssuer(ctx, entity, input.role);

  requireTenantQuota(ctx, 'serviceAccount', await countActiveServiceAccounts(ctx, { tenantId }));

  // Account and first key commit together: a failed key insert never leaves a keyless account behind.
  const { serviceAccount, apiKey: issued } = await db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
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
