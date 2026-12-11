// review status:unreviewed

import type { ActorContext } from '#/core/context';
import { tenantWrite } from '#/db/tenant-transaction';
import { dispatchMutation } from '#/lib/mutation-bus';
import { withOrganizationDefaults } from '#/modules/organization/helpers/select';
import { applyTenantStatusChange } from '#/modules/tenants/operations/apply-tenant-status-change';
import { markTenantDeleted } from '#/modules/tenants/operations/mark-tenant-deleted';
import { splitByPermission } from '#/permissions/split-by-permission';
import { log } from '#/utils/logger';

/** Deletes by marking the tenant deleted; members lose access in other processes once their guard caches expire. */
export async function deleteOrganizationsOp(ctx: ActorContext, ids: string[]) {
  const { actor, tenantId } = ctx.var;
  const { allowed, allowedIds, refusedIds } = await splitByPermission(ctx, 'delete', 'organization', ids);

  if (allowedIds.length > 0) {
    // The mark and its `organization.deleted` handlers commit together.
    await tenantWrite(ctx, async (txCtx) => {
      await markTenantDeleted(txCtx, { tenantId, by: actor.id });
      await dispatchMutation(txCtx, 'organization.deleted', { before: allowed.map(withOrganizationDefaults) });
    });
    await applyTenantStatusChange(ctx, tenantId);
  }

  log.info('Organizations deleted', { count: allowedIds.length, ids: allowedIds });

  return { results: [], refusedIds };
}
