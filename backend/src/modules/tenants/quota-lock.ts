// review:unreviewed

import { sql } from 'drizzle-orm';
import type { ChannelTypeBelowOrganization, ProductEntityType } from 'shared';
import type { ActorContext, DbContext } from '#/core/context';
import { countTenantEntityRows } from '#/modules/entities/entities-queries';
import { requireTenantQuota } from '#/modules/tenants/tenant-restrictions';
import type { Restrictions } from '#/modules/tenants/tenants-schema';

/** A transaction lock on the tenant's `key` quota: writes against it count one at a time across processes. */
export async function lockTenantQuota(txCtx: DbContext, { tenantId, key }: { tenantId: string; key: keyof Restrictions['quotas'] }) {
  await txCtx.var.db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`quota:${key}:${tenantId}`}, 0))`);
}

/** An entity type a tenant quota counts: an organization takes none, since its tenant holds one. */
type QuotaInsertEntityType = ChannelTypeBelowOrganization | ProductEntityType;

/**
 * Runs a create's `insert` under the tenant's quota lock: concurrent requests cannot pass the quota together.
 * @throws AppError 403 `restrict_by_app` when the inserted rows pass the quota; the throw rolls the insert back.
 */
export async function insertWithinTenantQuota<T>(txCtx: ActorContext, entityType: QuotaInsertEntityType, insert: () => Promise<T[]>): Promise<T[]> {
  const quota = txCtx.var.tenant.restrictions.quotas[entityType];
  if (quota === 'unlimited') return insert();

  await lockTenantQuota(txCtx, { tenantId: txCtx.var.tenantId, key: entityType });
  const rows = await insert();
  // A replay adds no row and skips the count: a replay at a full quota still answers with the earlier row.
  if (rows.length > 0) {
    const held = await countTenantEntityRows(txCtx, { entityType });
    requireTenantQuota(txCtx, entityType, held - rows.length, rows.length);
  }
  return rows;
}
