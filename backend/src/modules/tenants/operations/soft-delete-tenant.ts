// review:unreviewed

import type { DbContext } from '#/core/context';
import type { ActorId } from '#/db/utils/ids';
import { updateTenant } from '#/modules/tenants/tenants-queries';

/** Marks a tenant `deleted` in the enclosing transaction; call `applyTenantStatusChange` after commit. */
export async function softDeleteTenant(ctx: DbContext, { tenantId, by }: { tenantId: string; by: ActorId | null }): Promise<void> {
  await updateTenant(ctx, { id: tenantId, values: { status: 'deleted' }, by });
}
