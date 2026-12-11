// review status:unreviewed

import type { z } from '@hono/zod-openapi';
import { isChannelHideable } from 'shared';
import { getHideMoveOrder } from 'shared/utils/display-order';
import type { OrgContext, UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { updateStamps } from '#/db/utils/stamps';
import { writeTransaction } from '#/db/write-transaction';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { withActorRef } from '#/modules/actors/actor-refs';
import { membershipShownTo } from '#/modules/memberships/helpers/select';
import { findMembershipByIdInOrg, updateMembership } from '#/modules/memberships/memberships-queries';
import { type membershipUpdateBodySchema, personalViewKeys } from '#/modules/memberships/memberships-schema';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { countedRole, requireMemberManagement } from '#/permissions/role-assignment';
import { log } from '#/utils/logger';

type UpdateMembershipInput = z.infer<typeof membershipUpdateBodySchema>;

/**
 * Updates a membership's role, or the member's own hide, mute and menu order; its route admits sessions only.
 * @throws 400 `invalid_request` when hiding a channel type whose menu section sets `hideable: false`.
 * @throws 409 `write_conflict` when the role changed or the membership went after the checks read it.
 */
export async function updateMembershipOp(ctx: UserContext & OrgContext, membershipId: string, input: UpdateMembershipInput) {
  const actorId = ctx.var.user.id;
  const { role, hidden, muted, displayOrder } = input;

  const setsPersonalView = personalViewKeys.some((key) => input[key] !== undefined);
  // Also refused by the body schema; this check holds for every caller of the operation.
  if (role === undefined && !setsPersonalView) throw new AppError(400, 'invalid_request', 'warn');

  const membershipToUpdate = await findMembershipByIdInOrg(ctx, { membershipId });

  if (!membershipToUpdate) throw new AppError(404, 'not_found', 'warn', { entityType: 'user', meta: { membership: membershipId } });

  const updatedType = membershipToUpdate.channelType;
  const channel = { channelId: membershipToUpdate.channelId, channelType: updatedType };

  const orderToUpdate =
    displayOrder === undefined && hidden !== undefined && hidden !== membershipToUpdate.hidden
      ? getHideMoveOrder(ctx.var.memberships, updatedType, hidden)
      : displayOrder;

  // A manager's role change makes the membership a direct one, which outlasts what brought it along.
  const values = {
    ...(role !== undefined && { role, broughtAlong: false }),
    ...(orderToUpdate !== undefined && { displayOrder: orderToUpdate }),
    ...(muted !== undefined && { muted }),
    ...(hidden !== undefined && { hidden }),
    ...updateStamps(actorId),
  };
  // A role change writes only while the row holds the role the checks read.
  const checkedRole = role === undefined ? undefined : membershipToUpdate.role;

  const updatedMembership = await writeTransaction(ctx, async (txCtx) => {
    // Nobody raises a member past their own role or changes one who outranks them; a view change needs only a read.
    if (role !== undefined) {
      const roles = [role, countedRole(updatedType, membershipToUpdate.role)];
      await requireMemberManagement(txCtx, channel, roles, 'update', { userIds: [membershipToUpdate.userId] });
    } else await getValidChannel(txCtx, channel.channelId, updatedType, 'read');

    // Hide, mute and order are the member's own view of the channel: nobody sets them for someone else.
    const isActorsMembership = membershipToUpdate.userId === actorId;
    if (setsPersonalView && !isActorsMembership) {
      throw new AppError(403, 'forbidden', 'warn', { entityType: 'user', meta: { membership: membershipId } });
    }

    if (hidden && !isChannelHideable(updatedType)) {
      throw new AppError(400, 'invalid_request', 'warn', { entityType: updatedType, meta: { reason: 'not_hideable' } });
    }

    return updateMembership(txCtx, { id: membershipId, values, checkedRole });
  });
  if (!updatedMembership && checkedRole !== undefined) {
    throw new AppError(409, 'write_conflict', 'warn', { entityType: 'user', meta: { membership: membershipId } });
  }
  // Deleted after the read above: the same 404 as a membership never found.
  if (!updatedMembership) throw new AppError(404, 'not_found', 'warn', { entityType: 'user', meta: { membership: membershipId } });
  invalidateCache.user(updatedMembership.userId);

  log.info('Membership updated', { userId: updatedMembership.userId, membershipId: updatedMembership.id });

  return withActorRef(ctx, membershipShownTo(updatedMembership, actorId));
}
