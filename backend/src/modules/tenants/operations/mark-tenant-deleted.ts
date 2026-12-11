// review status:unreviewed

import type { DbContext } from '#/core/context';
import type { ActorId } from '#/db/utils/ids';
import { updateTenant } from '#/modules/tenants/tenants-queries';

/**
 * Marks a tenant deleted: a system admin can restore it before the sweep removes all of it `deletedTenantDays` later.
 * Runs in the enclosing transaction; call `applyTenantStatusChange` after the commit.
 */
export async function markTenantDeleted(ctx: DbContext, { tenantId, by }: { tenantId: string; by: ActorId }): Promise<void> {
  await updateTenant(ctx, { id: tenantId, values: { status: 'deleted' }, by });
}
