// review status:unreviewed

import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { type ChannelEntityType, checkAccessPerRow, entityIdColumnName, hierarchy, isChannel, rowToCheck } from 'shared';
import type { OrgContext } from '#/core/context';
import { channelTables } from '#/db/channel-tables.app';
import { updateStamps } from '#/db/utils/stamps';
import { writeTransaction } from '#/db/write-transaction';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { accessFrom } from '#/permissions/access';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { log } from '#/utils/logger';

interface ArchiveChannelInput {
  channelType: ChannelEntityType;
  channelId: string;
  includeDescendants?: boolean;
  archived: boolean;
}

/**
 * Archives or unarchives a channel and, with `includeDescendants`, the channels inside it the caller may update.
 * A descendant the caller reads but may not update is in `refusedIds`; an unreadable descendant is never named.
 * @throws The refusals of `getValidChannel` for `update`, which skips the archive check here alone.
 */
export async function archiveChannelOp(ctx: OrgContext, { channelType, channelId, includeDescendants = false, archived }: ArchiveChannelInput) {
  const { tenantId, organizationId } = ctx.var;
  const actorId = ctx.var.actor.id;
  const access = accessFrom(ctx);

  const { channel, changedIds, refusedIds } = await writeTransaction(ctx, async (txCtx) => {
    const tx = txCtx.var.db;
    const { entity: channel } = await getValidChannel(txCtx, channelId, channelType, 'update', { forUpdate: true, ignoreArchive: true });

    const changedIds: string[] = [];
    const refusedIds: string[] = [];
    if (channel.archived !== archived) {
      const table = channelTables[channelType]();
      await tx
        .update(table)
        .set({ archived, ...updateStamps(actorId) })
        .where(eq(table.id, channel.id));
      changedIds.push(channel.id);
    }
    if (!includeDescendants) return { channel, changedIds, refusedIds };

    for (const descendantType of hierarchy.getOrderedDescendants(channelType).filter(isChannel)) {
      const table = channelTables[descendantType]();
      const insideChannel = sql`${table}.${sql.identifier(entityIdColumnName(channelType))} = ${channel.id}`;
      const rows = await tx
        .select()
        .from(table)
        .where(and(insideChannel, ne(table.archived, archived)));
      if (!rows.length) continue;

      const toCheck = rows.map((row) => rowToCheck(descendantType, row));
      const [reads, updates] = [checkAccessPerRow(access, 'read', toCheck), checkAccessPerRow(access, 'update', toCheck)];
      const allowedIds: string[] = [];
      for (const row of rows) {
        if (updates.get(row.id)?.allowed) allowedIds.push(row.id);
        else if (reads.get(row.id)?.allowed) refusedIds.push(row.id);
      }
      if (!allowedIds.length) continue;

      await tx
        .update(table)
        .set({ archived, ...updateStamps(actorId) })
        .where(inArray(table.id, allowedIds));
      changedIds.push(...allowedIds);
    }
    return { channel, changedIds, refusedIds };
  });

  // CDC delivers each changed row to its readers as the versioned `channel.updated`.
  if (changedIds.length) invalidateCache.org(tenantId, organizationId);
  log.info(archived ? 'Channel archived' : 'Channel unarchived', { channelType, channelId: channel.id, changedIds, refusedIds });

  return { results: [], refusedIds };
}
