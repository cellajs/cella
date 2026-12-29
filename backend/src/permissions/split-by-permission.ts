// review:unreviewed

import { type ChannelEntityType, checkAccessPerRow, type EntityActionType, type ProductEntityType, rowToCheck } from 'shared';
import { AppError } from '#/core/app-error';
import type { ActorContext } from '#/core/context';
import { tenantRead } from '#/db/tenant-transaction';
import { resolveEntities } from '#/modules/entities/entities-queries';
import { accessFrom } from '#/permissions/access';
import { isBlockedByArchiveFor } from '#/permissions/archive';

/**
 * Splits `ids` into `allowedIds` and `rejectedIds` without distinguishing missing, out-of-scope, archived, or denied rows.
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

/** Partitions `ids` by permission without throwing 403; `forUpdate` locks matched rows until the transaction ends. */
export const partitionByPermission = async <K extends ChannelEntityType | ProductEntityType>(
  ctx: ActorContext,
  action: EntityActionType,
  entityType: K,
  ids: string[],
  { forUpdate = false }: { forUpdate?: boolean } = {},
) => {
  const { organizationId } = ctx.var;
  const resolved = await tenantRead(ctx, (readCtx) => resolveEntities(readCtx, { entityType, ids, organizationId, forUpdate }));
  // Organization rows lack organizationId: the lookup matched them by id.
  const entities = resolved.filter((entity) => !('organizationId' in entity) || entity.organizationId === organizationId);

  const rows = entities.map((entity) => rowToCheck<ChannelEntityType | ProductEntityType>(entityType, entity));
  const access = accessFrom(ctx);
  const actions = action === 'read' ? [action] : (['read', action] as const);
  const decisions = actions.map((asked) => checkAccessPerRow(access, asked, rows));

  // UUID columns match case-insensitively; compare requested ids in lowercase to match stored rows.
  const allowed = new Set(
    entities
      .filter((entity, i) => !isBlockedByArchiveFor(ctx, action, rows[i]) && decisions.every((results) => results.get(entity.id)?.allowed))
      .map((entity) => entity.id),
  );
  const allowedIds: string[] = [];
  const rejectedIds: string[] = [];
  for (const id of new Set(ids)) {
    const stored = id.toLowerCase();
    if (!allowed.has(stored)) rejectedIds.push(id);
    else if (!allowedIds.includes(stored)) allowedIds.push(stored);
  }

  return { allowedIds, rejectedIds, allowed: entities.filter((entity) => allowed.has(entity.id)) };
};
