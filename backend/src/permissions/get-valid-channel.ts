// review status:unreviewed

import type { ChannelEntityType, EntityActionType } from 'shared';
import { checkAccess, rowToCheck } from 'shared';
import type { ActorBinding, TenantDbContext } from '#/core/context';
import { AppError } from '#/core/error';
import { type PreconditionContext, requirePreconditions } from '#/core/preconditions';
import { resolveEntity } from '#/modules/entities/entities-queries';
import { type AccessContext, accessFrom } from '#/permissions/access';
import { type ArchiveContext, requireUnarchived } from '#/permissions/archive';
import type { EntityModel } from '#/tables';

/** `membership` is the binding that allowed the action: a membership row for a user, a stored binding for a service. */
export interface ValidChannelResult<T extends ChannelEntityType, G extends ActorBinding = ActorBinding> {
  entity: EntityModel<T>;
  membership: G | null;
}

/** `forUpdate` locks the row until the enclosing transaction ends. */
type ChannelLookup = { bySlug?: boolean; forUpdate?: boolean };

/**
 * Looks a channel entity up in the context's tenant; throws 404 when it is missing or belongs to another tenant.
 * Runs no permission check: never hand its row to a client before the caller's own action check authorizes it.
 */
export const resolveChannelInTenant = async <T extends ChannelEntityType>(
  ctx: TenantDbContext,
  entityId: string,
  entityType: T,
  { bySlug = false, forUpdate = false }: ChannelLookup = {},
): Promise<EntityModel<T>> => {
  const { tenantId } = ctx.var;
  const entity = await resolveEntity(ctx, { entityType, identifier: entityId, tenantId, bySlug, forUpdate });
  if (!entity) throw new AppError(404, 'not_found', 'warn', { entityType });
  return entity;
};

/**
 * Checks `action` on a channel entity; `membership` may be null while allowed, for an admin above it.
 * A merging update reads the row `forUpdate` in its write's transaction, or two overlapping merges lose a change.
 * `ignoreArchive` skips the archive check: only the archive route, a member's removal, an invitation's withdrawal and
 * the invitation list pass it.
 * @throws AppError 404 when the channel is not found or the caller may not read it.
 * @throws AppError 403 `channel_archived` when a channel above it is archived and `action` is no read, or it is
 * archived itself and `action` is no read or delete.
 * @throws AppError 403 `forbidden` when the caller reads the channel but may not perform `action`.
 */
export const getValidChannel = async <T extends ChannelEntityType>(
  ctx: TenantDbContext & AccessContext & PreconditionContext & ArchiveContext,
  entityId: string,
  entityType: T,
  action: Exclude<EntityActionType, 'create'>,
  { ignoreArchive = false, ...lookup }: ChannelLookup & { ignoreArchive?: boolean } = {},
): Promise<ValidChannelResult<T>> => {
  const entity = await resolveChannelInTenant(ctx, entityId, entityType, lookup);

  const row = rowToCheck(entityType, entity);
  const access = accessFrom(ctx);
  const read = checkAccess(access, 'read', row);
  // Without an actor (a public route) `accessFrom` makes a visitor, who holds no binding.
  if (!read.allowed) throw new AppError(404, 'not_found', 'warn', { entityType });
  if (!ignoreArchive) requireUnarchived(ctx, action, row);

  const { allowed, membership } = action === 'read' ? read : checkAccess(access, action, row);
  if (!allowed) throw new AppError(403, 'forbidden', 'warn', { entityType, meta: { action } });
  requirePreconditions(ctx, entityType, entity);

  return { entity, membership };
};
