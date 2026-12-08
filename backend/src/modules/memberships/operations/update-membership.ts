import type { z } from '@hono/zod-openapi';
import { isChannelHideable } from 'shared';
import { getHideMoveOrder } from 'shared/utils/display-order';
import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { updateStamps } from '#/db/utils/stamps';
import { writeTransaction } from '#/db/write-transaction';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { withActorRef } from '#/modules/actors/actor-refs';
import { membershipAsSeenBy } from '#/modules/memberships/helpers/select';
import { findMembershipByIdInOrg, updateMembership } from '#/modules/memberships/memberships-queries';
import { type membershipUpdateBodySchema, personalViewKeys } from '#/modules/memberships/memberships-schema';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { assertManagesMember, countedRole, withStoredMemberships } from '#/permissions/role-grant';
import { log } from '#/utils/logger';

type UpdateMembershipInput = z.infer<typeof membershipUpdateBodySchema>;

/**
 * Updates a membership's role, which needs the actor to manage members at both the new and the old role
 * (`assertManagesMember`), or the member's own hide, mute and menu order. Its route admits sessions only, so a service
 * account never edits a membership.
 * @throws 400 `invalid_request` when hiding a channel type whose menu section sets `hideable: false`.
 * @throws 409 `write_conflict` when the role changed or the membership went after the checks read it.
 */
export async function updateMembershipOp(ctx: UserContext, membershipId: string, input: UpdateMembershipInput) {
  const actorId = ctx.var.user.id;
  const { role, hidden, muted, displayOrder } = input;

  const setsPersonalView = personalViewKeys.some((key) => input[key] !== undefined);
  // Refused here as well as by the body schema, so the rule holds for every caller of the operation.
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
  const heldRole = role === undefined ? undefined : membershipToUpdate.role;

  const updatedMembership = await writeTransaction(ctx, async (txCtx) => {
    // A role change is an act on the channel: nobody raises a member past their own role or changes one who outranks
    // them. A member's own view needs no more than reading the channel.
    if (role !== undefined) {
      const stored = await withStoredMemberships(txCtx, [membershipToUpdate.userId]);
      await assertManagesMember(stored, channel, [role, countedRole(updatedType, membershipToUpdate.role)], 'update');
    } else await getValidChannel(txCtx, channel.channelId, updatedType, 'read');

    // Hide, mute and order are the member's own view of the channel: nobody sets them for someone else.
    const isActorsMembership = membershipToUpdate.userId === actorId;
    if (setsPersonalView && !isActorsMembership) {
      throw new AppError(403, 'forbidden', 'warn', { entityType: 'user', meta: { membership: membershipId } });
    }

    if (hidden && !isChannelHideable(updatedType)) {
      throw new AppError(400, 'invalid_request', 'warn', { entityType: updatedType, meta: { reason: 'not_hideable' } });
    }

    return updateMembership(txCtx, { id: membershipId, values, heldRole });
  });
  if (!updatedMembership && heldRole !== undefined) {
    throw new AppError(409, 'write_conflict', 'warn', { entityType: 'user', meta: { membership: membershipId } });
  }
  // Deleted after the read above (the member removed, the user deleted): the same 404 as a membership never found.
  if (!updatedMembership) throw new AppError(404, 'not_found', 'warn', { entityType: 'user', meta: { membership: membershipId } });
  invalidateCache.user(updatedMembership.userId);

  log.info('Membership updated', { userId: updatedMembership.userId, membershipId: updatedMembership.id });

  return withActorRef(ctx, membershipAsSeenBy(updatedMembership, actorId));
}
