// review status:unreviewed

import { eq } from 'drizzle-orm';
import { appConfig } from 'shared';
import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { withActorRef } from '#/modules/actors/actor-refs';
import { createTenant } from '#/modules/tenants/operations/create-tenant';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { countTenantsCreatedBy, findOrphanTenant, findTenant, lockTenantCreation } from '#/modules/tenants/tenants-queries';

/**
 * Creates a tenant for the signed-in user, or reuses the one they created that holds no organization yet.
 * @throws AppError 403 `restrict_by_app` when a user who is not a system admin created `selfServiceTenantsPerUser`
 * tenants already.
 * @throws AppError 500 `server_error` when the tenant it wrote cannot be read back.
 */
export async function selfCreateTenantOp(ctx: UserContext) {
  const { actor, isSystemAdmin } = ctx.var;
  const createdBy = actor.id;

  const id = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    await lockTenantCreation(txCtx, { createdBy });

    // Reuse this user's tenant that holds no organization yet: retries pile up no empty tenants.
    const orphanTenant = await findOrphanTenant(txCtx, { createdBy });
    if (orphanTenant) return orphanTenant.id;

    const quota = appConfig.selfServiceTenantsPerUser;
    if (!isSystemAdmin && (await countTenantsCreatedBy(txCtx, { createdBy })) >= quota) {
      throw new AppError(403, 'restrict_by_app', 'warn', { meta: { resource: 'tenant', quota } });
    }
    return (await createTenant(txCtx, { createdBy, userEmail: ctx.var.user.email })).id;
  });

  const tenant = await findTenant(ctx, { where: eq(tenantsTable.id, id) });
  if (!tenant) throw new AppError(500, 'server_error', 'error', { meta: { reason: 'created_tenant_not_found', tenantId: id } });
  return withActorRef(ctx, tenant);
}
