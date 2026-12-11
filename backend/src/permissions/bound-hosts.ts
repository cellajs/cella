// review status:unreviewed

import { boundHostIdOf, type ChannelEntityType, hierarchy, type ProductEntityType, productBindingOf, type RowToCheck, rowToCheck } from 'shared';
import type { TenantDbContext } from '#/core/context';
import { resolveEntities } from '#/modules/entities/entities-queries';

/** Hosts by id of the bound rows in `rows`; `checkAccess` refuses a bound row whose host is gone or soft-deleted. */
export const findBoundHosts = async (ctx: TenantDbContext, rows: RowToCheck[]): Promise<Map<string, RowToCheck>> => {
  const idsByType = new Map<string, Set<string>>();
  for (const row of rows) {
    const hostId = boundHostIdOf(row);
    const hostType = productBindingOf(row.entityType)?.hostProductType;
    if (hostId && hostType) idsByType.set(hostType, (idsByType.get(hostType) ?? new Set()).add(hostId));
  }

  const hosts = new Map<string, RowToCheck>();
  for (const [hostType, ids] of idsByType) {
    if (!hierarchy.isProduct(hostType)) continue;
    for (const row of await resolveEntities(ctx, { entityType: hostType, ids: [...ids], tenantId: ctx.var.tenantId })) {
      hosts.set(row.id, rowToCheck(hostType, row));
    }
  }
  return hosts;
};

/**
 * Locks the hosts of the `ids` rows, in id order, before the rows: a bound row's write moves its host (`bound_hosts`).
 * Taking the row first deadlocks with a host's delete, which holds the host and then its bound rows.
 */
export const lockBoundHostsOf = async (ctx: TenantDbContext, entityType: ChannelEntityType | ProductEntityType, ids: string[]): Promise<void> => {
  const binding = productBindingOf(entityType);
  if (!binding || !hierarchy.isProduct(binding.hostProductType) || ids.length === 0) return;
  const rows: Record<string, unknown>[] = await resolveEntities(ctx, { entityType, ids, tenantId: ctx.var.tenantId });
  const hostIds = new Set(rows.flatMap((row) => (typeof row[binding.column] === 'string' ? [row[binding.column] as string] : [])));
  await resolveEntities(ctx, { entityType: binding.hostProductType, ids: [...hostIds], tenantId: ctx.var.tenantId, forUpdate: true });
};
