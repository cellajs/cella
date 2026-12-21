// review:unreviewed

import { and, eq, isNull, sql } from 'drizzle-orm';
import type { DbContext } from '#/core/context';
import { quietTenantsSql } from '#/db/retention-batches';
import { applyTenantStatusChange } from '#/modules/tenants/operations/apply-tenant-status-change';
import { softDeleteTenant } from '#/modules/tenants/operations/soft-delete-tenant';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { log } from '#/utils/logger';

/** Soft-deletes tenants inactive for `quietOrganizationDays`; system admins can restore them before `removeDueTenants` runs. */
export async function deleteQuietTenants(ctx: DbContext): Promise<void> {
  const { rows } = await ctx.var.db.execute<{ id: string }>(sql.raw(quietTenantsSql()));
  for (const { id: tenantId } of rows) {
    // The select's own conditions: a tenant suspended or given an end since then keeps what its system admin set.
    const stillQuiet = and(eq(tenantsTable.status, 'active'), isNull(tenantsTable.expiresAt));
    if (!(await softDeleteTenant(ctx, { tenantId, by: null, where: stillQuiet }))) continue;
    await applyTenantStatusChange(ctx, tenantId);
    log.info('Quiet tenant deleted', { tenantId });
  }
}
