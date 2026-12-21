// review:unreviewed

import { archiveCloses, type EntityActionType, type RowToCheck, rowToCheck } from 'shared';
import type { DbContext, Env } from '#/core/context';
import { AppError } from '#/core/error';
import { loadArchivedChannelIds } from '#/middlewares/guard/archived-channels-cache';
import { channelIdColumnsOf, type MembershipChannel } from '#/modules/memberships/helpers/membership-helpers';

/** Context carrying archived channel ids populated by `orgGuard`. */
export interface ArchiveContext {
  var: Partial<Pick<Env['Variables'], 'archivedChannelIds'>>;
}

/** Sentinel set that throws 500 if a nested write runs without `orgGuard`. */
const unguardedArchive: ReadonlySet<string> = new (class extends Set<string> {
  override has(): boolean {
    throw new AppError(500, 'server_error', 'error', { meta: { reason: 'Archive check without the organization guard' } });
  }
})();

/**
 * Returns whether an archived channel at or above `row` blocks `action`.
 * @throws AppError 500 when a nested write runs without `orgGuard`.
 */
export const archiveClosesFor = (ctx: ArchiveContext, action: EntityActionType, row: RowToCheck): boolean =>
  archiveCloses(action, row, ctx.var.archivedChannelIds ?? unguardedArchive);

/**
 * Rejects writes in or below an archived channel before permission evaluation.
 * @throws AppError 403 `channel_archived`, or 500 when a nested write runs without `orgGuard`.
 */
export const requireUnarchived = (ctx: ArchiveContext, action: EntityActionType, row: RowToCheck): void => {
  if (archiveClosesFor(ctx, action, row)) throw new AppError(403, 'channel_archived', 'warn', { entityType: row.entityType });
};

/** Checks whether a channel or its ancestors are archived for join flows running without `orgGuard`. */
export const archiveClosesJoin = async (ctx: DbContext, channel: MembershipChannel): Promise<boolean> => {
  const { organizationId } = channelIdColumnsOf(channel);
  const archivedChannelIds = await loadArchivedChannelIds(ctx, { tenantId: channel.tenantId, organizationId });
  return archiveClosesFor({ var: { archivedChannelIds } }, 'update', rowToCheck(channel.entityType, channel));
};
