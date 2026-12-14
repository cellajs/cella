// review status:unreviewed

import { boundHostIdOf, type ChannelEntityType, checkAccessPerRow, type EntityActionType, type ProductEntityType, rowToCheck } from 'shared';
import type { ActorContext } from '#/core/context';
import { AppError } from '#/core/error';
import { tenantRead } from '#/db/tenant-transaction';
import { resolveEntities } from '#/modules/entities/entities-queries';
import { accessFrom } from '#/permissions/access';
import { archiveClosesFor } from '#/permissions/archive';
import { findBoundHosts, lockBoundHostsOf } from '#/permissions/bound-hosts';

/**
 * Splits `ids` into `allowedIds` and `refusedIds`: the batch twin of `getValidProduct` and `getValidChannel`.
 * Refuses an id whose row is missing, outside the request's tenant or organization, unreadable, denied `action`, or
 * closed to `action` by an archived channel. The answer never tells these apart: `refusedIds` keeps the request order.
 * @throws AppError 403 if no entities are allowed.
 */
export const splitByPermission = async <K extends ChannelEntityType | ProductEntityType>(
  ctx: ActorContext,
  action: EntityActionType,
  entityType: K,
  ids: string[],
) => {
  const split = await partitionByPermission(ctx, action, entityType, ids);
  if (!split.allowedIds.length) throw new AppError(403, 'forbidden', 'warn', { entityType });
  return split;
};

/**
 * `splitByPermission` without the 403; `forUpdate` locks every row read until the calling transaction ends.
 * `includeDeleted` names the setting of the transaction the caller holds: a read with that setting joins it without a
 * savepoint. The lookups leave deleted rows out themselves, whatever the setting.
 */
export const partitionByPermission = async <K extends ChannelEntityType | ProductEntityType>(
  ctx: ActorContext,
  action: EntityActionType,
  entityType: K,
  ids: string[],
  { forUpdate = false, includeDeleted = false }: { forUpdate?: boolean; includeDeleted?: boolean } = {},
) => {
  // The rows carry `createdBy` for the owner relation.
  const resolved = await tenantRead(
    ctx,
    async (readCtx) => {
      if (forUpdate) await lockBoundHostsOf(readCtx, entityType, ids);
      return resolveEntities(readCtx, { entityType, ids, tenantId: ctx.var.tenantId, forUpdate });
    },
    { includeDeleted },
  );
  // The organization row carries no organizationId; a route without `orgGuard` sets none.
  const { organizationId } = ctx.var;
  const entities = resolved.filter((entity) => !organizationId || !('organizationId' in entity) || entity.organizationId === organizationId);

  const rows = entities.map((entity) => rowToCheck(entityType, entity));
  const access = accessFrom(ctx);
  const hosts = rows.some((row) => boundHostIdOf(row))
    ? await tenantRead(ctx, (readCtx) => findBoundHosts(readCtx, rows), { includeDeleted })
    : new Map();
  const actions = action === 'read' ? [action] : (['read', action] as const);
  const decisions = actions.map((asked) => checkAccessPerRow(access, asked, rows, hosts));

  // A uuid column matches an id in any letter case, so a requested id is compared in the case the row stores.
  const allowed = new Set(
    entities
      .filter((entity, i) => !archiveClosesFor(ctx, action, rows[i]) && decisions.every((results) => results.get(entity.id)?.allowed))
      .map((entity) => entity.id),
  );
  const allowedIds: string[] = [];
  const refusedIds: string[] = [];
  for (const id of new Set(ids)) {
    const stored = id.toLowerCase();
    if (!allowed.has(stored)) refusedIds.push(id);
    else if (!allowedIds.includes(stored)) allowedIds.push(stored);
  }

  return { allowedIds, refusedIds, allowed: entities.filter((entity) => allowed.has(entity.id)) };
};
