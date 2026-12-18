// review:unreviewed

import { sql } from 'drizzle-orm';
import type { DbContext } from '#/core/context';
import { quietTenantsSql } from '#/db/retention-batches';
import { applyTenantStatusChange } from '#/modules/tenants/operations/apply-tenant-status-change';
import { softDeleteTenant } from '#/modules/tenants/operations/soft-delete-tenant';
import { log } from '#/utils/logger';

/**
 * Sets each tenant whose organization was quiet for `quietOrganizationDays` to `deleted`, as an organization's delete
 * does: a system admin can restore it until `removeDueTenants` removes it, and a restore starts the period again.
 */
export async function deleteQuietTenants(ctx: DbContext): Promise<void> {
  const { rows } = await ctx.var.db.execute<{ id: string }>(sql.raw(quietTenantsSql()));
  for (const { id: tenantId } of rows) {
    await softDeleteTenant(ctx, { tenantId, by: null });
    await applyTenantStatusChange(ctx, tenantId);
    log.info('Quiet tenant deleted', { tenantId });
  }
}
