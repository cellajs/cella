// review:unreviewed

import { and, eq, isNull, sql } from 'drizzle-orm';
import type { DbContext } from '#/core/context';
import { quietTenantsSql } from '#/db/retention-batches';
import { writeTransaction } from '#/db/write-transaction';
import { dispatchMutation } from '#/lib/mutation-bus';
import { findOrganizationById } from '#/modules/organization/organization-queries';
import { applyTenantStatusChange } from '#/modules/tenants/operations/apply-tenant-status-change';
import { softDeleteTenant } from '#/modules/tenants/operations/soft-delete-tenant';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { log } from '#/utils/logger';

/**
 * Soft-deletes tenants inactive for `quietOrganizationDays` and dispatches `organization.deleted` in the same
 * transaction; system admins can restore them before `removeDueTenants` runs.
 */
export async function deleteQuietTenants(ctx: DbContext): Promise<void> {
  const { rows } = await ctx.var.db.execute<{ id: string }>(sql.raw(quietTenantsSql()));
  for (const { id: organizationId } of rows) {
    // The select's own conditions: a tenant suspended or given an end since then keeps what its system admin set.
    const stillQuiet = and(eq(tenantsTable.status, 'active'), isNull(tenantsTable.expiresAt));
    const deleted = await writeTransaction(ctx, async (txCtx) => {
      const organization = await findOrganizationById(txCtx, { id: organizationId });
      if (!(await softDeleteTenant(txCtx, { id: organizationId, by: null, where: stillQuiet }))) return false;
      if (organization) await dispatchMutation(txCtx, 'organization.deleted', { before: [organization] });
      return true;
    });
    if (!deleted) continue;
    await applyTenantStatusChange(ctx, organizationId);
    log.info('Quiet tenant deleted', { organizationId });
  }
}
