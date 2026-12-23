// review:unreviewed

import { and, count, eq, isNull } from 'drizzle-orm';
import { appConfig } from 'shared';
import { baseDb, getMaintenanceDb } from '#/db/db';
import { productTables } from '#/db/product-tables.app';
import { tenantReadById } from '#/db/tenant-transaction';
import { sendToSystemRoom } from '#/lib/system-room';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { findMemberUserIdsByTenant } from '#/modules/memberships/memberships-queries';
import { deleteDueTenant, findDueTenants } from '#/modules/tenants/tenants-queries';
import { deleteOrphanedAccounts } from '#/modules/user/operations/delete-accounts';
import { findOrphanedAnonymousUserIds } from '#/modules/user/user-queries';
import { getIsoDate, isoDateAgo } from '#/utils/iso-date';
import { log } from '#/utils/logger';
import { TimeSpan } from '#/utils/time-span';
import { tenantRemovedEmail } from '../../../../emails';

const dbCtx = { var: { db: baseDb } };

/** Counts of the tenant's members and existing rows per product type, one line each. */
async function countTenantRows(organizationId: string): Promise<string[]> {
  const [members] = await baseDb.select({ total: count() }).from(membershipsTable).where(eq(membershipsTable.organizationId, organizationId));
  const products = await tenantReadById(organizationId, async (db) => {
    const lines: string[] = [];
    for (const [entityType, getTable] of Object.entries(productTables)) {
      const table = getTable();
      const [{ total }] = await db
        .select({ total: count() })
        .from(table)
        .where(and(eq(table.organizationId, organizationId), isNull(table.deletedAt)));
      lines.push(`${entityType}: ${total}`);
    }
    return lines;
  });
  return [`members: ${members.total}`, ...products];
}

/**
 * Hard-deletes tenants past `deletedDays` or `expiresAt`, along with orphaned unproven accounts.
 * @returns Count of deleted tenants; throws after all tenants are processed if any failed.
 */
export async function deleteDueTenants(): Promise<number> {
  const due = { deletedBefore: isoDateAgo(new TimeSpan(appConfig.retention.deletedDays, 'd')), now: getIsoDate() };
  const tenants = await findDueTenants(dbCtx, due);

  let deletedCount = 0;
  const failed: string[] = [];
  for (const tenant of tenants) {
    const { operatorEmails } = appConfig.tenantKinds[tenant.kind];
    try {
      const counts = operatorEmails ? await countTenantRows(tenant.id) : [];
      const memberIds = await findMemberUserIdsByTenant(dbCtx, { organizationId: tenant.id });
      // A tenant's rows can take longer to delete than the runtime pool lets a statement run.
      const deleted = await deleteDueTenant({ var: { db: getMaintenanceDb('tenant removal') } }, { id: tenant.id });
      // Restored, deleted again or given more time since the listing: kept, and no email.
      if (!deleted) continue;
      deletedCount += 1;
      const orphaned = await findOrphanedAnonymousUserIds(dbCtx, { ids: memberIds });
      if (orphaned.length > 0) await deleteOrphanedAccounts(dbCtx, { userIds: orphaned });
      log.info('Tenant deleted', { organizationId: tenant.id, kind: tenant.kind, counts, orphanedAccounts: orphaned.length });
      if (!operatorEmails) continue;
      const deletedAt = tenant.status === 'deleted' ? tenant.statusChangedAt : (tenant.expiresAt ?? due.now);
      const statics = { organizationId: tenant.id, organizationName: tenant.organizationName, deletedAt, removedAt: getIsoDate(), counts };
      await sendToSystemRoom(tenantRemovedEmail, statics).catch((err) =>
        log.error('Failed to report the removal of a tenant', { organizationId: tenant.id, err }),
      );
    } catch (error) {
      failed.push(tenant.id);
      log.error('Deleting a due tenant failed', { organizationId: tenant.id, err: error });
    }
  }

  if (failed.length > 0) throw new Error(`Deleting due tenants failed for ${failed.length} tenant(s)`);
  return deletedCount;
}
