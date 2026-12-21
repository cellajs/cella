// review:unreviewed

import { type ChannelEntityType, checkAccessPerRow, type EntityActionType, type ProductEntityType, rowToCheck } from 'shared';
import type { ActorContext } from '#/core/context';
import { AppError } from '#/core/error';
import { tenantRead } from '#/db/tenant-transaction';
import { resolveEntities } from '#/modules/entities/entities-queries';
import { accessFrom } from '#/permissions/access';
import { archiveClosesFor } from '#/permissions/archive';

/**
 * Splits `ids` into `allowedIds` and `refusedIds` without distinguishing missing, out-of-scope, archived, or denied rows.
 * @throws AppError 403 when no requested entities are allowed.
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
 * Partitions `ids` by permission without throwing 403; `forUpdate` locks matched rows until the transaction ends.
 * `includeDeleted` matches the caller's transaction setting to avoid a savepoint while lookups still exclude deleted rows.
 */
export const partitionByPermission = async <K extends ChannelEntityType | ProductEntityType>(
  ctx: ActorContext,
  action: EntityActionType,
  entityType: K,
  ids: string[],
  { forUpdate = false, includeDeleted = false }: { forUpdate?: boolean; includeDeleted?: boolean } = {},
) => {
  const resolved = await tenantRead(ctx, (readCtx) => resolveEntities(readCtx, { entityType, ids, tenantId: ctx.var.tenantId, forUpdate }), {
    includeDeleted,
  });
  // Organization rows lack organizationId, and routes without orgGuard omit it.
  const { organizationId } = ctx.var;
  const entities = resolved.filter((entity) => !organizationId || !('organizationId' in entity) || entity.organizationId === organizationId);

  const rows = entities.map((entity) => rowToCheck(entityType, entity));
  const access = accessFrom(ctx);
  const actions = action === 'read' ? [action] : (['read', action] as const);
  const decisions = actions.map((asked) => checkAccessPerRow(access, asked, rows));

  // UUID columns match case-insensitively; compare requested ids in lowercase to match stored rows.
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
