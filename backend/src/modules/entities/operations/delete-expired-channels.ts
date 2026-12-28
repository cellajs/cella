// review:unreviewed

import { and, eq, exists, inArray, lt } from 'drizzle-orm';
import { type ChannelEntityType, hierarchy } from 'shared';
import type { DbContext } from '#/core/context';
import { channelTables } from '#/db/channel-tables.gen';
import { writeTransaction } from '#/db/write-transaction';
import { dispatchMutation } from '#/lib/mutation-bus';
import { organizationColumnOf } from '#/modules/entities/entities-queries';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import type { CapturedModel } from '#/tables';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '#/utils/logger';

/** Channels one transaction deletes at most: each goes with all it holds, which CDC reads as one transaction. */
const batchSize = 10;

/**
 * Deletes the archived channels below the organization past their `expiresAt` in an active tenant, a parent before its
 * children, with all they hold, and dispatches `<type>.deleted` in each batch's transaction.
 */
export async function deleteExpiredChannels(ctx: DbContext): Promise<void> {
  // Typed wide: the loop compiles in a hierarchy with no channel below the organization.
  const channelTypes: readonly ChannelEntityType[] = hierarchy.channelTypesBelowOrganization;
  for (const channelType of channelTypes) {
    const table = channelTables[channelType]();
    let deletedCount = 0;
    let batch: number;
    do {
      batch = await writeTransaction(ctx, async (txCtx) => {
        const { db } = txCtx.var;
        const activeTenant = db
          .select({ id: tenantsTable.id })
          .from(tenantsTable)
          .where(and(eq(tenantsTable.id, organizationColumnOf(channelType)), eq(tenantsTable.status, 'active')));
        const expired = and(eq(table.archived, true), lt(table.expiresAt, getIsoDate()), exists(activeTenant));
        const due = db.select({ id: table.id }).from(table).where(expired).limit(batchSize);
        // Checked on the row too: an unarchive that commits while the delete waits for the row keeps the channel.
        const deleted = await db
          .delete(table)
          .where(and(inArray(table.id, due), expired))
          .returning();
        // Cast: `table` is the table of `channelType`.
        if (deleted.length) await dispatchMutation(txCtx, `${channelType}.deleted`, { before: deleted as CapturedModel<ChannelEntityType>[] });
        return deleted.length;
      });
      deletedCount += batch;
    } while (batch > 0);
    if (deletedCount) log.info('Expired channels deleted', { channelType, count: deletedCount });
  }
}
