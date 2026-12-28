// review:unreviewed

import { and, eq } from 'drizzle-orm';
import type { DbContext } from '#/core/context';
import { writeTransaction } from '#/db/write-transaction';
import { type MembershipModel, membershipsTable } from '#/modules/memberships/memberships-db';
import { lockMembershipsOfUsers } from '#/modules/memberships/memberships-queries';

/**
 * Deletes the user's membership of a channel, plus those below it for an organization.
 * @returns Every membership it deleted; none when the user holds no membership of the channel.
 */
export const deleteMyMembership = async (
  ctx: DbContext,
  { userId, channelType, channelId }: Pick<MembershipModel, 'userId' | 'channelType' | 'channelId'>,
) => {
  const ofChannel = and(
    eq(membershipsTable.userId, userId),
    eq(membershipsTable.channelType, channelType),
    eq(membershipsTable.channelId, channelId),
  );
  return writeTransaction(ctx, async (txCtx) => {
    const { db } = txCtx.var;
    const held = (await db.select({ organizationId: membershipsTable.organizationId }).from(membershipsTable).where(ofChannel)).at(0);
    if (!held) return [];
    const { organizationId } = held;
    await lockMembershipsOfUsers(txCtx, { userIds: [userId], organizationId });

    return db
      .delete(membershipsTable)
      .where(
        channelType === 'organization' ? and(eq(membershipsTable.userId, userId), eq(membershipsTable.organizationId, organizationId)) : ofChannel,
      )
      .returning();
  });
};
