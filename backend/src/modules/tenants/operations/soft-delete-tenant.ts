// review:unreviewed

import type { DbContext } from '#/core/context';
import type { ActorId } from '#/db/utils/ids';
import { updateTenant } from '#/modules/tenants/tenants-queries';

/**
 * Sets a tenant's status to `deleted`: a system admin can restore it before the sweep removes all of it `deletedDays` later.
 * Runs in the enclosing transaction; call `applyTenantStatusChange` after the commit.
 * @param by - Null for the retention job's delete of a quiet tenant.
 */
export async function softDeleteTenant(ctx: DbContext, { tenantId, by }: { tenantId: string; by: ActorId | null }): Promise<void> {
  await updateTenant(ctx, { id: tenantId, values: { status: 'deleted' }, by });
}
