import {
  bindingOf,
  boundHostIdOf,
  buildSubjectFromEntity,
  type ChannelEntityType,
  hierarchy,
  type ProductEntityType,
  type SubjectForPermission,
} from 'shared';
import type { TenantDbContext } from '#/core/context';
import { resolveEntities } from '#/modules/entities/entities-queries';

/**
 * The host rows the bound subjects among `subjects` name, as subjects by host id, read on the caller's connection in its
 * tenant. A host that is gone or soft-deleted is absent, which `checkAccess` refuses.
 */
export const findBoundHosts = async (ctx: TenantDbContext, subjects: SubjectForPermission[]): Promise<Map<string, SubjectForPermission>> => {
  const idsByType = new Map<string, Set<string>>();
  for (const subject of subjects) {
    const hostId = boundHostIdOf(subject);
    const hostType = bindingOf(subject.entityType)?.hostProductType;
    if (hostId && hostType) idsByType.set(hostType, (idsByType.get(hostType) ?? new Set()).add(hostId));
  }

  const hosts = new Map<string, SubjectForPermission>();
  for (const [hostType, ids] of idsByType) {
    if (!hierarchy.isProduct(hostType)) continue;
    for (const row of await resolveEntities(ctx, { entityType: hostType, ids: [...ids], tenantId: ctx.var.tenantId })) {
      hosts.set(row.id, buildSubjectFromEntity(hostType, row));
    }
  }
  return hosts;
};

/**
 * Locks the hosts the rows of `ids` name, in id order, ahead of the rows: a write of a bound row moves its host
 * (`bound_hosts` trigger), and a write that holds the host and then the row, as a delete of the host and its bound rows
 * does, would deadlock with one that holds the row first. A no-op for a type no binding names.
 */
export const lockBoundHostsOf = async (ctx: TenantDbContext, entityType: ChannelEntityType | ProductEntityType, ids: string[]): Promise<void> => {
  const binding = bindingOf(entityType);
  if (!binding || !hierarchy.isProduct(binding.hostProductType) || ids.length === 0) return;
  const rows: Record<string, unknown>[] = await resolveEntities(ctx, { entityType, ids, tenantId: ctx.var.tenantId });
  const hostIds = new Set(rows.flatMap((row) => (typeof row[binding.column] === 'string' ? [row[binding.column] as string] : [])));
  await resolveEntities(ctx, { entityType: binding.hostProductType, ids: [...hostIds], tenantId: ctx.var.tenantId, forUpdate: true });
};
