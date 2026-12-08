import { checkAccess, hierarchy, productBindingOf, type RowToCheck } from 'shared';
import type { ActorContext } from '#/core/context';
import { AppError } from '#/core/error';
import { accessFrom } from '#/permissions/access';
import { requireUnarchived } from '#/permissions/archive';
import { getIsoDate } from '#/utils/iso-date';

/**
 * The row as the insert writes it: a host column the values leave out is null (the new row is not bound), a
 * product's `publishedAt` is null (a draft), a channel's is now (its column default), and the writer is the caller.
 */
const asInserted = (row: RowToCheck, actorId: string | undefined): RowToCheck => {
  const { entityType, fields } = row;
  if (!fields) return row;
  const column = productBindingOf(entityType)?.column;
  const defaults: Record<string, unknown> = {};
  if (column && !(column in fields)) defaults[column] = null;
  if (hierarchy.canDraft(entityType) && fields.publishedAt === undefined)
    defaults.publishedAt = hierarchy.isProduct(entityType) ? null : getIsoDate();
  return { ...row, createdBy: row.createdBy ?? actorId, fields: { ...fields, ...defaults } };
};

/**
 * Create check for a product or channel entity, separate from read/update/delete because the row does not exist yet.
 * The row comes from `rowToCheckFrom` or `rowToCheck`, which refuse an omitted ancestor id: the check never falls
 * back to a channel above. Synchronous: the archive check reads the ids `orgGuard` put on the context.
 * @param host - For a bound row, the host row it names as the caller loaded it (`findBoundHosts`): without it the
 *   create is refused.
 * @throws AppError 403 `forbidden` when the placement denies the create. A caller who cannot read the home channel never
 *   gets here: `resolvePlacement` answers 404 for that home.
 * @throws AppError 403 `channel_archived` when the channel the new row would be homed in, or one above it, is archived.
 * @throws AppError 409 when the row names another organization than the request.
 * @throws AppError 500 for a row below the organization on a context without `orgGuard`.
 */
export const canCreateEntity = (ctx: ActorContext, row: RowToCheck, host?: RowToCheck | null) => {
  const { entityType } = row;
  const access = accessFrom(ctx);
  const inserted = asInserted(row, 'visitor' in access ? undefined : access.actorId);
  const { allowed } = checkAccess(access, 'create', inserted, host);
  if (!allowed) throw new AppError(403, 'forbidden', 'warn', { entityType });
  // After the grant check: a caller that may not create here learns nothing of the channel's state.
  requireUnarchived(ctx, 'create', row);

  // Defense in depth: a row inside an organization must name the organization of the request.
  const { organization } = ctx.var;
  if (!organization) {
    if (entityType === 'organization') return;
    throw new AppError(500, 'server_error', 'error', {
      entityType,
      meta: { reason: 'Create below the organization without the organization guard' },
    });
  }
  const organizationId = row.channelIds.organization;
  if (organizationId && organizationId !== organization.id) throw new AppError(409, 'organization_mismatch', 'error', { entityType });
};
