// review:unreviewed

import type { ChannelTypeBelowOrganization, ProductEntityType } from 'shared';
import type { ActorContext, DbContext } from '#/core/context';
import { takeAdvisoryLock } from '#/db/utils/advisory-lock';
import { countTenantEntityRows } from '#/modules/entities/entities-queries';
import { requireTenantQuota } from '#/modules/tenants/tenant-restrictions';
import type { Restrictions } from '#/modules/tenants/tenants-schema';

/** A transaction lock on the tenant's `key` quota: writes against it count one at a time across processes. */
export async function lockTenantQuota(txCtx: DbContext, { organizationId, key }: { organizationId: string; key: keyof Restrictions['quotas'] }) {
  await takeAdvisoryLock(txCtx, `quota:${key}:${organizationId}`);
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

  await lockTenantQuota(txCtx, { organizationId: txCtx.var.organizationId, key: entityType });
  const rows = await insert();
  // Replays add no row and skip the quota check, returning the earlier row even at full quota.
  if (rows.length > 0) {
    const held = await countTenantEntityRows(txCtx, { entityType });
    requireTenantQuota(txCtx, entityType, held - rows.length, rows.length);
  }
  return rows;
}
