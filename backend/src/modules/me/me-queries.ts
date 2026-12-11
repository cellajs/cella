// review status:unreviewed

import { and, eq } from 'drizzle-orm';
import type { ChannelEntityType } from 'shared';
import type { DbContext } from '#/core/context';
import { writeTransaction } from '#/db/write-transaction';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { deleteNestedMemberships } from '#/modules/memberships/memberships-queries';

interface DeleteMyMembershipOpts {
  userId: string;
  channelType: ChannelEntityType;
  channelId: string;
}

/**
 * Deletes the user's membership of a channel, plus those below it for an organization and those nested under it for a
 * menu parent; undefined when none exists.
 */
export const deleteMyMembership = async (ctx: DbContext, { userId, channelType, channelId }: DeleteMyMembershipOpts) => {
  const deleted = await writeTransaction(ctx, async (txCtx) => {
    const left = await txCtx.var.db
      .delete(membershipsTable)
      .where(
        channelType === 'organization'
          ? and(eq(membershipsTable.userId, userId), eq(membershipsTable.organizationId, channelId))
          : and(eq(membershipsTable.userId, userId), eq(membershipsTable.channelType, channelType), eq(membershipsTable.channelId, channelId)),
      )
      .returning({
        id: membershipsTable.id,
        userId: membershipsTable.userId,
        channelType: membershipsTable.channelType,
        channelId: membershipsTable.channelId,
      });
    await deleteNestedMemberships(txCtx, { lost: left });
    return left;
  });
  return deleted.find((row) => row.channelId === channelId);
};
