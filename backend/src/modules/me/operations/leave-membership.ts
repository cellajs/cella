// review status:unreviewed

import type { ChannelEntityType } from 'shared';
import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { deleteMyMembership } from '#/modules/me/me-queries';
import { log } from '#/utils/logger';

/**
 * The user leaves one channel.
 * @throws AppError 404 `not_found` when the user holds no membership there, whether or not the channel exists.
 */
export async function leaveMembershipOp(ctx: UserContext, channelType: ChannelEntityType, channelId: string) {
  // A non-member gets the 404 of a missing channel: a 204 would confirm that the id exists.
  const deleted = await deleteMyMembership(ctx, { userId: ctx.var.user.id, channelType, channelId });
  if (!deleted) throw new AppError(404, 'not_found', 'warn', { entityType: channelType });

  invalidateCache.user(ctx.var.user.id);
  log.info('User left channel');
}
