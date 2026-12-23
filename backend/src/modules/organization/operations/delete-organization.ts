// review:unreviewed

import type { ActorContext } from '#/core/context';
import { tenantWrite } from '#/db/tenant-transaction';
import { dispatchMutation } from '#/lib/mutation-bus';
import { applyTenantStatusChange } from '#/modules/tenants/operations/apply-tenant-status-change';
import { softDeleteTenant } from '#/modules/tenants/operations/soft-delete-tenant';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { log } from '#/utils/logger';

/**
 * Deletes the context's organization by soft-deleting its tenant; members lose access in other processes once their
 * guard caches expire.
 * @throws The rejections of `getValidChannel` for `delete`.
 */
export async function deleteOrganizationOp(ctx: ActorContext): Promise<void> {
  const { organizationId } = ctx.var;
  // The tenant's status and its `organization.deleted` handlers commit together.
  const deleted = await tenantWrite(ctx, async (txCtx) => {
    const { entity } = await getValidChannel(txCtx, organizationId, 'organization', 'delete', { forUpdate: true });
    // A delete that committed first did the work: this one writes and dispatches nothing.
    if (!(await softDeleteTenant(txCtx, { id: organizationId, by: ctx.var.actor.id }))) return false;
    await dispatchMutation(txCtx, 'organization.deleted', { before: [entity] });
    return true;
  });
  if (!deleted) return;

  await applyTenantStatusChange(ctx, organizationId);
  log.info('Organization deleted', { organizationId });
}
