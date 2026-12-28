// review:unreviewed

import { type EntityActionType, isBlockedByArchive, type RowToCheck, rowToCheck } from 'shared';
import { AppError } from '#/core/app-error';
import type { DbContext, Env } from '#/core/context';
import { loadArchivedChannelIds } from '#/middlewares/guard/archived-channels-cache';
import { channelIdColumnsOf, type MembershipChannel } from '#/modules/memberships/helpers/membership-helpers';

/** Context carrying archived channel ids populated by `orgGuard`. */
export interface ArchiveContext {
  var: Partial<Pick<Env['Variables'], 'archivedChannelIds'>>;
}

/**
 * Returns whether an archived channel at or above `row` blocks `action`.
 * @throws AppError 500 when a write below the organization runs without `orgGuard`.
 */
export const isBlockedByArchiveFor = (ctx: ArchiveContext, action: EntityActionType, row: RowToCheck): boolean => {
  const { archivedChannelIds } = ctx.var;
  // Reads and the organization itself run without `orgGuard`: neither looks up an id.
  if (!archivedChannelIds && action !== 'read' && row.entityType !== 'organization')
    throw new AppError(500, 'server_error', 'error', { meta: { reason: 'Archive check without the organization guard' } });
  return isBlockedByArchive(action, row, archivedChannelIds ?? new Set());
};

/**
 * Rejects writes in or below an archived channel before permission evaluation.
 * @throws AppError 403 `channel_archived`, or 500 when a write below the organization runs without `orgGuard`.
 */
export const requireUnarchived = (ctx: ArchiveContext, action: EntityActionType, row: RowToCheck): void => {
  if (isBlockedByArchiveFor(ctx, action, row)) throw new AppError(403, 'channel_archived', 'warn', { entityType: row.entityType });
};

/** Checks whether a channel or any of its ancestors are archived, for flows running without `orgGuard`. */
export const isChannelOrAncestorArchived = async (ctx: DbContext, channel: MembershipChannel): Promise<boolean> => {
  const { organizationId } = channelIdColumnsOf(channel);
  const archivedChannelIds = await loadArchivedChannelIds(ctx, organizationId);
  return isBlockedByArchiveFor({ var: { archivedChannelIds } }, 'update', rowToCheck(channel.entityType, channel));
};
