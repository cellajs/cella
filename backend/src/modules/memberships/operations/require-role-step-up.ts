// review:unreviewed

import type { ChannelEntityType } from 'shared';
import type { UserContext } from '#/core/context';
import { requireStepUp } from '#/modules/auth/core';
import { administersNothing } from '#/permissions/federation-roles';

/**
 * Asks a session that gives a role that administers for a step-up: its holder keeps the role after the session ends.
 * Runs ahead of the write's transaction, as the proof is read through a pool connection of its own.
 * @throws AppError 403 `step_up_required` with what the user can offer in `meta.methods`.
 */
export const requireRoleStepUp = async (ctx: UserContext, channelType: ChannelEntityType, role: string) => {
  if (!administersNothing(channelType, role)) await requireStepUp(ctx, 'code');
};
