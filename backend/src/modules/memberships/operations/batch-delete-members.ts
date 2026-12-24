// review:unreviewed

import type { z } from '@hono/zod-openapi';
import type { OrgContext, UserContext } from '#/core/context';
import { writeTransaction } from '#/db/write-transaction';
import { dispatchMutation } from '#/lib/mutation-bus';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { updateStreamMemberships } from '#/modules/entities/stream/subscriber-manager';
import { deleteMembershipsByIds, findMembershipsByUserIdsAndChannel } from '#/modules/memberships/memberships-queries';
import { requireMemberManagement } from '#/permissions/role-assignment';
import type { channelRefSchema } from '#/schemas';
import { log } from '#/utils/logger';

interface DeleteMembershipsInput extends z.infer<typeof channelRefSchema> {
  userIds: string[];
}

/** Call after a removal commits: holders' streams in this process stop reading these memberships ahead of CDC. */
export const afterMembershipsRemoved = (removed: { id: string; userId: string }[]) => {
  const removedIds = removed.map(({ id }) => id);
  for (const userId of new Set(removed.map((row) => row.userId))) {
    updateStreamMemberships(userId, removedIds);
    invalidateCache.user(userId);
  }
};

/**
 * Deletes the channel's memberships of these users; a user id without a membership comes back rejected.
 * @throws AppError 403 `forbidden` (`entityType: 'user'`) when the actor's roles do not read the channel's people.
 * @throws AppError 403 `role_exceeds_actor` when one outranks the actor: nobody is removed.
 * @throws AppError 409 `write_conflict` when one changed role or left after the checks read them: nobody is removed.
 */
export async function batchDeleteMembersOp(ctx: UserContext & OrgContext, { userIds, channelId, channelType }: DeleteMembershipsInput) {
  // Read first for their roles: no detail about them is returned before the checks pass.
  const targets = await findMembershipsByUserIdsAndChannel(ctx, { userIds, channelId });
  const rejectedIds = userIds.filter((id) => !targets.some((target) => target.userId === id));

  const deleted = await writeTransaction(ctx, async (txCtx) => {
    await requireMemberManagement(
      txCtx,
      { channelId, channelType },
      targets.map((target) => target.role),
      'delete',
      { ignoreArchive: true, userIds: targets.map((target) => target.userId) },
    );
    const gone = await deleteMembershipsByIds(txCtx, { rows: targets.map((target) => ({ id: target.id, checkedRole: target.role })) });
    await dispatchMutation(txCtx, 'membership.deleted', { before: gone });
    return gone;
  });

  if (deleted.length) {
    afterMembershipsRemoved(deleted);
    log.info('Memberships deleted', { count: targets.length, userIds: targets.map((target) => target.userId) });
  }

  return { results: [], rejectedIds };
}
