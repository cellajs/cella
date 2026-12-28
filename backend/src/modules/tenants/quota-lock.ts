// review:unreviewed

import type { ChannelTypeBelowOrganization, ProductEntityType } from 'shared';
import type { ActorContext, DbContext } from '#/core/context';
import { takeAdvisoryLock } from '#/db/utils/advisory-lock';
import { TTLCache } from '#/lib/ttl-cache';
import { countTenantEntityRows } from '#/modules/entities/entities-queries';
import { requireTenantQuota } from '#/modules/tenants/tenant-restrictions';
import type { Restrictions } from '#/modules/tenants/tenants-schema';

/** A transaction lock on the tenant's `key` quota: writes against it count one at a time across processes. */
export async function lockTenantQuota(txCtx: DbContext, { organizationId, key }: { organizationId: string; key: keyof Restrictions['quotas'] }) {
  await takeAdvisoryLock(txCtx, `quota:${key}:${organizationId}`);
}

/** An entity type a tenant quota counts: an organization takes none, since its tenant holds one. */
type QuotaInsertEntityType = ChannelTypeBelowOrganization | ProductEntityType;

/** Rows of one entity type that this process may still insert in a tenant before it counts again. */
interface UncountedRoom {
  /** The quota the room was counted against; a changed quota counts again. */
  quota: number;
  /** Changed in place by each insert: a `set` would restart the minute. */
  rows: number;
}

/** The part of a tenant's room left that one process inserts without counting: a twentieth. */
const uncountedRoomOf = (quota: number, held: number): number => Math.floor((quota - held) / 20);

/** By `<organizationId>:<entityType>`, for one minute after the count that set it. */
const uncountedRooms = new TTLCache<UncountedRoom>({ maxEntries: 5000, defaultTtlMs: 60_000 });

/**
 * Runs a create's `insert` within the tenant's quota. An exact count under the quota lock opens a room of a twentieth
 * of what is left, for one minute: inserts that fit it take no lock and no count. Fewer than 20 rows left count every
 * insert. One API process creating one request at a time never passes the quota; each further process can pass it by its own room.
 * @throws AppError 403 `restrict_by_app` when the inserted rows pass the quota; the throw rolls the insert back.
 */
export async function insertWithinTenantQuota<T>(txCtx: ActorContext, entityType: QuotaInsertEntityType, insert: () => Promise<T[]>): Promise<T[]> {
  const quota = txCtx.var.tenant.restrictions.quotas[entityType];
  if (quota === 'unlimited') return insert();

  const { organizationId } = txCtx.var;
  const roomKey = `${organizationId}:${entityType}`;
  const room = uncountedRooms.get(roomKey);
  const open = room !== undefined && room.quota === quota && room.rows > 0;
  if (!open) await lockTenantQuota(txCtx, { organizationId, key: entityType });

  const rows = await insert();
  // Replays add no row and skip the quota check, returning the earlier row even at full quota.
  if (rows.length === 0) return rows;
  if (open && rows.length <= room.rows) {
    room.rows -= rows.length;
    return rows;
  }
  // A batch larger than the open room counts without the lock.
  const held = await countTenantEntityRows(txCtx, { entityType });
  requireTenantQuota(txCtx, entityType, held - rows.length, rows.length);
  const uncounted = uncountedRoomOf(quota, held);
  if (uncounted > 0) uncountedRooms.set(roomKey, { quota, rows: uncounted });
  return rows;
}
