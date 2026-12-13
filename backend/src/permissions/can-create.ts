// review status:unreviewed

import { checkAccess, hierarchy, productBindingOf, type RowToCheck } from 'shared';
import type { ActorContext } from '#/core/context';
import { AppError } from '#/core/error';
import { accessFrom } from '#/permissions/access';
import { requireUnarchived } from '#/permissions/archive';
import { getIsoDate } from '#/utils/iso-date';

/** The row as the insert writes it, omitted fields filled in and the caller as writer. */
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
 * Create check with no fallback to a channel above: `rowToCheck` and `rowToCheckFrom` refuse an omitted ancestor id.
 * `resolveRowHome` calls it after answering 404 to a caller who cannot read the home channel.
 * @param host - For a bound row, its host loaded by the calling code (`findBoundHosts`); without it the create is refused.
 * @throws AppError 403 `forbidden` when the home denies the create.
 * @throws AppError 403 `channel_archived` when the channel the new row would be homed in, or one above it, is archived.
 * @throws AppError 409 when the row names another organization than the request.
 * @throws AppError 500 for a row below the organization on a context without `orgGuard`.
 */
export const requireCanCreate = (ctx: ActorContext, row: RowToCheck, host?: RowToCheck | null) => {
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
