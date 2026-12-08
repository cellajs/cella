import type { z } from '@hono/zod-openapi';
import type { UserContext } from '#/core/context';
import { writeTransaction } from '#/db/write-transaction';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { updateStreamMemberships } from '#/modules/entities/stream/subscriber-manager';
import { deleteMembershipsByIds, findMembershipsByUserIdsAndChannel } from '#/modules/memberships/memberships-queries';
import { assertManagesMember, countedRole, withStoredMemberships } from '#/permissions/role-grant';
import type { channelRefSchema } from '#/schemas';
import { log } from '#/utils/logger';

type DeleteMembershipsInput = z.infer<typeof channelRefSchema> & { userIds: string[] };

/**
 * What follows the commit of a removal of memberships, whatever removed them: their holders' open streams in this
 * process stop reading through them at once, ahead of the CDC delivery, and their cached memberships go.
 */
export const afterMembershipsRemoved = (removed: { id: string; userId: string }[]) => {
  const removedIds = removed.map(({ id }) => id);
  for (const userId of new Set(removed.map((row) => row.userId))) {
    updateStreamMemberships(userId, removedIds);
    invalidateCache.user(userId);
  }
};

/**
 * Deletes the channel's memberships of these users, which needs the actor to manage members at each of their roles
 * (`assertManagesMember`, `delete`); a user id without one comes back rejected.
 * @throws AppError 403 `forbidden` (`entityType: 'user'`) when the actor's roles do not read the channel's people.
 * @throws AppError 403 `role_exceeds_actor` when one of them outranks the actor (`assertRoleGrant`): nobody is removed.
 * @throws AppError 409 `write_conflict` when one of them changed role or left after the checks read them: nobody is removed.
 */
export async function deleteMembershipsOp(ctx: UserContext, { userIds, channelId, channelType }: DeleteMembershipsInput) {
  // Read first for their roles: nothing about them answers before the checks have.
  const targets = await findMembershipsByUserIdsAndChannel(ctx, { userIds, channelId });
  const rejectedIds = userIds.filter((id) => !targets.some((target) => target.userId === id));

  const deleted = await writeTransaction(ctx, async (txCtx) => {
    const stored = await withStoredMemberships(
      txCtx,
      targets.map((target) => target.userId),
    );
    await assertManagesMember(
      stored,
      { channelId, channelType },
      targets.map((target) => countedRole(channelType, target.role)),
      'delete',
      { ignoreArchive: true },
    );
    return deleteMembershipsByIds(txCtx, { rows: targets.map((target) => ({ id: target.id, heldRole: target.role })) });
  });

  if (deleted.length) {
    afterMembershipsRemoved(deleted);
    log.info('Memberships deleted', { count: targets.length, userIds: targets.map((target) => target.userId) });
  }

  return { results: [], rejectedIds };
}
