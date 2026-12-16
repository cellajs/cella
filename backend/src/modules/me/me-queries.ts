// review:unreviewed

import { and, eq } from 'drizzle-orm';
import type { ChannelEntityType } from 'shared';
import type { DbContext } from '#/core/context';
import { writeTransaction } from '#/db/write-transaction';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { deleteNestedMemberships, endBroughtAlongMemberships, lockMembershipsOfUsers } from '#/modules/memberships/memberships-queries';

interface DeleteMyMembershipOpts {
  userId: string;
  channelType: ChannelEntityType;
  channelId: string;
}

/**
 * Deletes the user's membership of a channel, plus those below it for an organization, those nested under it for a
 * menu parent, and the organization's once nothing brings it along; undefined when none exists.
 */
export const deleteMyMembership = async (ctx: DbContext, { userId, channelType, channelId }: DeleteMyMembershipOpts) => {
  const ofChannel = and(
    eq(membershipsTable.userId, userId),
    eq(membershipsTable.channelType, channelType),
    eq(membershipsTable.channelId, channelId),
  );
  return writeTransaction(ctx, async (txCtx) => {
    const { db } = txCtx.var;
    const held = (await db.select({ organizationId: membershipsTable.organizationId }).from(membershipsTable).where(ofChannel)).at(0);
    if (!held) return;
    const { organizationId } = held;
    await lockMembershipsOfUsers(txCtx, { userIds: [userId], organizationId });

    const left = await db
      .delete(membershipsTable)
      .where(
        channelType === 'organization' ? and(eq(membershipsTable.userId, userId), eq(membershipsTable.organizationId, organizationId)) : ofChannel,
      )
      .returning({
        id: membershipsTable.id,
        userId: membershipsTable.userId,
        channelType: membershipsTable.channelType,
        channelId: membershipsTable.channelId,
      });
    await deleteNestedMemberships(txCtx, { lost: left });
    await endBroughtAlongMemberships(txCtx, { organizationId, userIds: [userId] });
    return left.find((row) => row.channelId === channelId);
  });
};
