import { bindingOf, checkAccess, hierarchy, type SubjectForPermission } from 'shared';
import type { ActorContext } from '#/core/context';
import { AppError } from '#/core/error';
import { accessFrom } from '#/permissions/access';
import { assertNotArchived } from '#/permissions/archive';
import { getIsoDate } from '#/utils/iso-date';

/**
 * The subject as the insert writes it: a binding column the values leave out is null (the new row is not bound), a
 * product's `publishedAt` is null (a draft), a channel's is now (its column default), and the writer is the caller.
 */
const asInserted = (subject: SubjectForPermission, actorId: string | undefined): SubjectForPermission => {
  const { entityType, row } = subject;
  if (!row) return subject;
  const column = bindingOf(entityType)?.column;
  const defaults: Record<string, unknown> = {};
  if (column && !(column in row)) defaults[column] = null;
  if (hierarchy.canDraft(entityType) && row.publishedAt === undefined) defaults.publishedAt = hierarchy.isProduct(entityType) ? null : getIsoDate();
  return { ...subject, createdBy: subject.createdBy ?? actorId, row: { ...row, ...defaults } };
};

/**
 * Create check for a product or channel entity, separate from read/update/delete because the row does not exist yet.
 * The subject comes from `buildSubject` or `buildSubjectFromEntity`, which refuse an omitted ancestor id, so the check
 * never falls back to a broader scope. Synchronous: the archive check reads the ids `orgGuard` put on the context.
 * @param host - For a bound row, the host row it names as the caller loaded it (`findBoundHosts`): without it the
 *   create is refused.
 * @throws AppError 403 `forbidden` when the placement denies the create. A caller who cannot read the home channel never
 *   gets here: `resolvePlacement` answers 404 for that home.
 * @throws AppError 403 `channel_archived` when the channel the new row would be homed in, or one above it, is archived.
 * @throws AppError 409 when the subject names another organization than the request.
 * @throws AppError 500 for a subject below the organization on a context without `orgGuard`.
 */
export const canCreateEntity = (ctx: ActorContext, subject: SubjectForPermission, host?: SubjectForPermission | null) => {
  const { entityType } = subject;
  const access = accessFrom(ctx);
  const inserted = asInserted(subject, 'visitor' in access ? undefined : access.actorId);
  const { allowed } = checkAccess(access, 'create', inserted, host);
  if (!allowed) throw new AppError(403, 'forbidden', 'warn', { entityType });
  // After the grant check: a caller that may not create here learns nothing of the channel's state.
  assertNotArchived(ctx, 'create', subject);

  // Defense in depth: a subject scoped to an organization must name the organization of the request.
  const { organization } = ctx.var;
  if (!organization) {
    if (entityType === 'organization') return;
    throw new AppError(500, 'server_error', 'error', {
      entityType,
      meta: { reason: 'Create below the organization without the organization guard' },
    });
  }
  const organizationId = subject.channelIds.organization;
  if (organizationId && organizationId !== organization.id) throw new AppError(409, 'organization_mismatch', 'error', { entityType });
};
