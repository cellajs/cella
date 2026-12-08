import { archiveCloses, buildSubjectFromEntity, type EntityActionType, type SubjectForPermission } from 'shared';
import type { DbContext, Env } from '#/core/context';
import { AppError } from '#/core/error';
import type { MembershipEntity } from '#/lib/module';
import { loadArchivedChannelIds } from '#/middlewares/guard/archived-channels-cache';
import { channelIdColumnsOf } from '#/modules/memberships/helpers/membership-helpers';

/** What the archive check reads: the ids `orgGuard` sets. */
export interface ArchiveContext {
  var: Partial<Pick<Env['Variables'], 'archivedChannelIds'>>;
}

/**
 * The archived ids of a context without `orgGuard`. `archiveCloses` asks them only for a write with an ancestor below the
 * organization, and such a write on that context means a route was defined without its guard: a server error, as
 * `requestOrganization` answers.
 */
const unguardedArchive: ReadonlySet<string> = new (class extends Set<string> {
  override has(): boolean {
    throw new AppError(500, 'server_error', 'error', { meta: { reason: 'Archive check without the organization guard' } });
  }
})();

/**
 * Whether an archived channel `subject` acts in or below refuses `action`: the bulk split's form of {@link assertNotArchived}.
 * @throws AppError 500 for a write with an ancestor below the organization on a context without `orgGuard`.
 */
export const archiveClosesFor = (ctx: ArchiveContext, action: EntityActionType, subject: SubjectForPermission): boolean =>
  archiveCloses(action, subject, ctx.var.archivedChannelIds ?? unguardedArchive);

/**
 * Refuses a write in or below an archived channel, ahead of the engine and to system admins too.
 * @throws AppError 403 `channel_archived` when a channel `subject` acts in or below is archived (`archiveCloses`).
 * @throws AppError 500 for a write with an ancestor below the organization on a context without `orgGuard`.
 */
export const assertNotArchived = (ctx: ArchiveContext, action: EntityActionType, subject: SubjectForPermission): void => {
  if (archiveClosesFor(ctx, action, subject)) throw new AppError(403, 'channel_archived', 'warn', { entityType: subject.entityType });
};

/**
 * Whether the channel or one above it is archived, which refuses joining it: for a join without `orgGuard`, such as an
 * invitation's accept or an LTI launch or import, which reads its organization's archived ids itself.
 */
export const archiveClosesJoin = async (ctx: DbContext, channel: MembershipEntity): Promise<boolean> => {
  const { organizationId } = channelIdColumnsOf(channel);
  const archivedChannelIds = await loadArchivedChannelIds(ctx, { tenantId: channel.tenantId, organizationId });
  return archiveClosesFor({ var: { archivedChannelIds } }, 'update', buildSubjectFromEntity(channel.entityType, channel));
};
