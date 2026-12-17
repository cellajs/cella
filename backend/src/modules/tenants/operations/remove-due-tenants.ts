// review:unreviewed

import { count, eq } from 'drizzle-orm';
import { appConfig } from 'shared';
import { baseDb, getMaintenanceDb } from '#/db/db';
import { productTables } from '#/db/product-tables.app';
import { tenantReadById } from '#/db/tenant-transaction';
import { sendToSystemRoom } from '#/lib/system-room';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { findMemberUserIdsByTenant } from '#/modules/memberships/memberships-queries';
import { findDueTenants, removeDueTenant } from '#/modules/tenants/tenants-queries';
import { deleteOrphanedAccounts } from '#/modules/user/operations/delete-accounts';
import { findOrphanedAnonymousUserIds } from '#/modules/user/user-queries';
import { getIsoDate, isoDateAgo } from '#/utils/iso-date';
import { log } from '#/utils/logger';
import { TimeSpan } from '#/utils/time-span';
import { tenantRemovedEmail } from '../../../../emails';

const dbCtx = { var: { db: baseDb } };

/** Counts of the tenant's members and existing rows per product type, one line each. */
async function countTenantRows(tenantId: string): Promise<string[]> {
  const [members] = await baseDb.select({ total: count() }).from(membershipsTable).where(eq(membershipsTable.tenantId, tenantId));
  const products = await tenantReadById(tenantId, async (db) => {
    const lines: string[] = [];
    for (const [entityType, getTable] of Object.entries(productTables)) {
      const table = getTable();
      const [{ total }] = await db.select({ total: count() }).from(table).where(eq(table.tenantId, tenantId));
      lines.push(`${entityType}: ${total}`);
    }
    return lines;
  });
  return [`members: ${members.total}`, ...products];
}

/**
 * Removes the tenants deleted over `deletedDays` ago or past `expiresAt`, with everything in them.
 * A member with no proven address and no membership left goes too, an app's fixture account included.
 * A tenant that fails stays due: the next run tries it again.
 * @returns The number of tenants removed.
 * @throws After every tenant ran, when any of them failed: the jobs service records a failed run.
 */
export async function removeDueTenants(): Promise<number> {
  const due = { deletedBefore: isoDateAgo(new TimeSpan(appConfig.retention.deletedDays, 'd')), now: getIsoDate() };
  const tenants = await findDueTenants(dbCtx, due);

  let removed = 0;
  const failed: string[] = [];
  for (const tenant of tenants) {
    const { operatorEmails } = appConfig.tenantKinds[tenant.kind];
    try {
      const counts = operatorEmails ? await countTenantRows(tenant.id) : [];
      const memberIds = await findMemberUserIdsByTenant(dbCtx, { tenantId: tenant.id });
      // A tenant's rows can take longer to delete than the runtime pool lets a statement run.
      const deleted = await removeDueTenant({ var: { db: getMaintenanceDb('tenant removal') } }, { tenantId: tenant.id });
      // Restored, deleted again or given more time since the listing: kept, and no email.
      if (!deleted) continue;
      removed += 1;
      const orphaned = await findOrphanedAnonymousUserIds(dbCtx, { ids: memberIds });
      if (orphaned.length > 0) await deleteOrphanedAccounts(dbCtx, { userIds: orphaned });
      log.info('Tenant removed', { tenantId: tenant.id, kind: tenant.kind, counts, orphanedAccounts: orphaned.length });
      if (!operatorEmails) continue;
      const deletedAt = tenant.status === 'deleted' ? tenant.statusChangedAt : (tenant.expiresAt ?? due.now);
      const statics = { tenantId: tenant.id, organizationName: tenant.organizationName, deletedAt, removedAt: getIsoDate(), counts };
      await sendToSystemRoom(tenantRemovedEmail, statics).catch((err) =>
        log.error('Failed to report the removal of a tenant', { tenantId: tenant.id, err }),
      );
    } catch (error) {
      failed.push(tenant.id);
      log.error('Removing a due tenant failed', { tenantId: tenant.id, err: error });
    }
  }

  if (failed.length > 0) throw new Error(`Removing due tenants failed for ${failed.length} tenant(s)`);
  return removed;
}
