// review:unreviewed

import { and, eq, type SQL } from 'drizzle-orm';
import type { DbContext } from '#/core/context';
import type { ActorId } from '#/db/utils/ids';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { updateTenant } from '#/modules/tenants/tenants-queries';

interface SoftDeleteTenantOpts {
  tenantId: string;
  by: ActorId | null;
  /** What else the caller read of the tenant before it decided to delete. */
  where?: SQL;
}

/**
 * Marks an active tenant `deleted` in the enclosing transaction; call `applyTenantStatusChange` after commit.
 * @returns False for a tenant that is no longer active or outside `where`: a status set meanwhile stays as written.
 */
export async function softDeleteTenant(ctx: DbContext, { tenantId, by, where }: SoftDeleteTenantOpts): Promise<boolean> {
  const active = and(eq(tenantsTable.status, 'active'), where);
  return (await updateTenant(ctx, { id: tenantId, values: { status: 'deleted' }, by, where: active })) !== undefined;
}
