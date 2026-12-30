// review:unreviewed

import { type ChannelEntityType, type EntityRole, rowToCheck } from 'shared';
import type { OrgContext, UserContext } from '#/core/context';
import { tenantWrite } from '#/db/tenant-transaction';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { type MembershipBase, toMembershipBase } from '#/modules/memberships/helpers/select';
import { insertMemberships } from '#/modules/memberships/operations/insert-memberships';
import { requireUnarchived } from '#/permissions/archive';
import type { EntityModel } from '#/tables';
import { log } from '#/utils/logger';

/**
 * Adds the caller to a channel with `role`; a member keeps the membership they hold, an archived channel's too.
 * It checks no permission and no rule: the module decides first who may join, and requires a membership above the
 * channel. A caller without one would get an organization membership from the insert.
 * @throws AppError 403 `channel_archived`, 409 `resource_already_exists` when a concurrent join inserted the row first.
 * @public
 */
export async function joinChannel<T extends ChannelEntityType>(
  ctx: UserContext & OrgContext,
  channelType: T,
  row: EntityModel<T>,
  role: EntityRole,
): Promise<MembershipBase> {
  const { user, memberships } = ctx.var;
  const held = memberships.find((membership) => membership.channelType === channelType && membership.channelId === row.id);
  if (held) return toMembershipBase(held);

  requireUnarchived(ctx, 'update', rowToCheck<ChannelEntityType>(channelType, row));
  const [joined] = await tenantWrite(ctx, (txCtx) =>
    insertMemberships(txCtx, { items: [{ userId: user.id, role, entity: row, createdBy: user.id }] }),
  );

  invalidateCache.user(user.id);
  log.info('Channel joined', { channelType, channelId: row.id, role });
  return joined;
}
