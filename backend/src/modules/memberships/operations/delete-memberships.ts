import type { z } from '@hono/zod-openapi';
import { buildSubjectFromEntity } from 'shared';
import type { UserContext } from '#/core/context';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { updateStreamMemberships } from '#/modules/entities/stream/subscriber-manager';
import { deleteMembershipsByIds, findMembershipsByUserIdsAndChannel } from '#/modules/memberships/memberships-queries';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { assertRoleGrant } from '#/permissions/role-grant';
import { assertReadsPeople } from '#/permissions/visible-people';
import type { channelRefSchema } from '#/schemas';
import { log } from '#/utils/logger';

type DeleteMembershipsInput = z.infer<typeof channelRefSchema> & { userIds: string[] };

/**
 * Deletes the channel's memberships of these users, which needs `delete` on it and the read of its people; a user id
 * without one comes back rejected.
 * @throws AppError 403 `forbidden` (`entityType: 'user'`) when the actor's roles do not read the channel's people.
 * @throws AppError 403 `role_exceeds_actor` when one of them outranks the actor (`assertRoleGrant`): nobody is removed.
 */
export async function deleteMembershipsOp(ctx: UserContext, { userIds, channelId, channelType }: DeleteMembershipsInput) {
  const { entity } = await getValidChannel(ctx, channelId, channelType, 'delete');
  assertReadsPeople(ctx, channelType, entity);

  const targets = await findMembershipsByUserIdsAndChannel(ctx, { userIds, channelId: entity.id });
  const rejectedIds = userIds.filter((id) => !targets.some((target) => target.userId === id));

  // Removing a member is refused where granting their role would be.
  const subject = buildSubjectFromEntity(channelType, entity);
  for (const target of targets) assertRoleGrant(ctx, { subject, role: target.role, action: 'delete' });

  if (targets.length) {
    const deleted = await deleteMembershipsByIds(ctx, { ids: targets.map((target) => target.id) });
    // A removed member's open streams stop reading through these memberships at the commit; the CDC delivery repeats it.
    const deletedIds = deleted.map((row) => row.id);
    for (const userId of new Set(deleted.map((row) => row.userId))) updateStreamMemberships(userId, deletedIds);
    for (const target of targets) invalidateCache.user(target.userId);
    log.info('Memberships deleted', { count: targets.length, userIds: targets.map((target) => target.userId) });
  }

  return { results: [], rejectedIds };
}
