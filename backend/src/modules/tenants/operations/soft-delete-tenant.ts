// review:unreviewed

import { and, ne, type SQL } from 'drizzle-orm';
import type { DbContext } from '#/core/context';
import type { ActorId } from '#/db/utils/ids';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { updateTenant } from '#/modules/tenants/tenants-queries';

interface SoftDeleteTenantOpts {
  tenantId: string;
  by: ActorId | null;
  /** What a caller that decided from an earlier read expects of the tenant: one outside it is left as it is. */
  where?: SQL;
}

/**
 * Marks a tenant `deleted` in the enclosing transaction; call `applyTenantStatusChange` after commit.
 * @returns False when nothing was written: the tenant is deleted already, or outside `where`.
 */
export async function softDeleteTenant(ctx: DbContext, { tenantId, by, where }: SoftDeleteTenantOpts): Promise<boolean> {
  const undeleted = and(ne(tenantsTable.status, 'deleted'), where);
  return (await updateTenant(ctx, { id: tenantId, values: { status: 'deleted' }, by, where: undeleted })) !== undefined;
}
