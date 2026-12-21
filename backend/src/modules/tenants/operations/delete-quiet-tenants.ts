// review:unreviewed

import { sql } from 'drizzle-orm';
import type { DbContext } from '#/core/context';
import { quietTenantsSql } from '#/db/retention-batches';
import { writeTransaction } from '#/db/write-transaction';
import { dispatchMutation } from '#/lib/mutation-bus';
import { findOrganizationByTenant } from '#/modules/organization/organization-queries';
import { applyTenantStatusChange } from '#/modules/tenants/operations/apply-tenant-status-change';
import { softDeleteTenant } from '#/modules/tenants/operations/soft-delete-tenant';
import { log } from '#/utils/logger';

/**
 * Soft-deletes tenants inactive for `quietOrganizationDays` and dispatches `organization.deleted` in the same
 * transaction; system admins can restore them before `removeDueTenants` runs.
 */
export async function deleteQuietTenants(ctx: DbContext): Promise<void> {
  const { rows } = await ctx.var.db.execute<{ id: string }>(sql.raw(quietTenantsSql()));
  for (const { id: tenantId } of rows) {
    await writeTransaction(ctx, async (txCtx) => {
      const organization = await findOrganizationByTenant(txCtx, { tenantId });
      await softDeleteTenant(txCtx, { tenantId, by: null });
      if (organization) await dispatchMutation(txCtx, 'organization.deleted', { before: [organization] });
    });
    await applyTenantStatusChange(ctx, tenantId);
    log.info('Quiet tenant deleted', { tenantId });
  }
}
