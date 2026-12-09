import { archiveCloses, type EntityActionType, type RowToCheck, rowToCheck } from 'shared';
import type { DbContext, Env } from '#/core/context';
import { AppError } from '#/core/error';
import type { MembershipChannel } from '#/lib/module';
import { loadArchivedChannelIds } from '#/middlewares/guard/archived-channels-cache';
import { channelIdColumnsOf } from '#/modules/memberships/helpers/membership-helpers';

/** What the archive check reads: the ids `orgGuard` sets. */
export interface ArchiveContext {
  var: Partial<Pick<Env['Variables'], 'archivedChannelIds'>>;
}

/** For a context without `orgGuard`: a write with an ancestor below the organization means a route lacks its guard. */
const unguardedArchive: ReadonlySet<string> = new (class extends Set<string> {
  override has(): boolean {
    throw new AppError(500, 'server_error', 'error', { meta: { reason: 'Archive check without the organization guard' } });
  }
})();

/**
 * Whether an archived channel at or above `row` refuses `action`; the bulk split's form of `requireUnarchived`.
 * @throws AppError 500 for a write with an ancestor below the organization on a context without `orgGuard`.
 */
export const archiveClosesFor = (ctx: ArchiveContext, action: EntityActionType, row: RowToCheck): boolean =>
  archiveCloses(action, row, ctx.var.archivedChannelIds ?? unguardedArchive);

/**
 * Refuses a write in or below an archived channel, ahead of the engine and to system admins too.
 * @throws AppError 403 `channel_archived` when a channel `row` lies in or below is archived (`archiveCloses`).
 * @throws AppError 500 for a write with an ancestor below the organization on a context without `orgGuard`.
 */
export const requireUnarchived = (ctx: ArchiveContext, action: EntityActionType, row: RowToCheck): void => {
  if (archiveClosesFor(ctx, action, row)) throw new AppError(403, 'channel_archived', 'warn', { entityType: row.entityType });
};

/** For a join without `orgGuard`: whether the channel or a channel above it is archived, which refuses the join. */
export const archiveClosesJoin = async (ctx: DbContext, channel: MembershipChannel): Promise<boolean> => {
  const { organizationId } = channelIdColumnsOf(channel);
  const archivedChannelIds = await loadArchivedChannelIds(ctx, { tenantId: channel.tenantId, organizationId });
  return archiveClosesFor({ var: { archivedChannelIds } }, 'update', rowToCheck(channel.entityType, channel));
};
