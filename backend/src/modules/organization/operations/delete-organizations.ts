// review:unreviewed

import type { ActorContext } from '#/core/context';
import { tenantWrite } from '#/db/tenant-transaction';
import { dispatchMutation } from '#/lib/mutation-bus';
import { applyTenantStatusChange } from '#/modules/tenants/operations/apply-tenant-status-change';
import { softDeleteTenant } from '#/modules/tenants/operations/soft-delete-tenant';
import { splitByPermission } from '#/permissions/split-by-permission';
import { log } from '#/utils/logger';

/** Deletes by soft-deleting the tenant; members lose access in other processes once their guard caches expire. */
export async function deleteOrganizationsOp(ctx: ActorContext, ids: string[]) {
  const { actor, tenantId } = ctx.var;
  const { allowed, allowedIds, refusedIds } = await splitByPermission(ctx, 'delete', 'organization', ids);

  if (allowedIds.length > 0) {
    // The tenant's status and its `organization.deleted` handlers commit together.
    const deleted = await tenantWrite(ctx, async (txCtx) => {
      if (!(await softDeleteTenant(txCtx, { tenantId, by: actor.id }))) return false;
      await dispatchMutation(txCtx, 'organization.deleted', { before: allowed });
      return true;
    });
    // A tenant suspended or deleted since the guard admitted this request keeps that status.
    if (!deleted) return { results: [], refusedIds: ids };
    await applyTenantStatusChange(ctx, tenantId);
  }

  log.info('Organizations deleted', { count: allowedIds.length, ids: allowedIds });

  return { results: [], refusedIds };
}
