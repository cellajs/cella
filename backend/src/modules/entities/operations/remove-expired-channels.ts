// review:unreviewed

import { and, eq, exists, inArray, lt } from 'drizzle-orm';
import type { DbContext } from '#/core/context';
import { channelTables } from '#/db/channel-tables.app';
import { channelTypesBelowOrganization } from '#/db/retention-batches';
import { writeTransaction } from '#/db/write-transaction';
import { endBroughtAlongMembershipsOfChannels } from '#/modules/memberships/memberships-queries';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '#/utils/logger';

/** Channels one transaction removes at most: each goes with all it holds, which CDC reads as one transaction. */
const batchSize = 10;

/**
 * Removes the archived channels below the organization past their `expiresAt` in an active tenant, a parent before its
 * children, with all they hold, and ends the organization memberships they brought along, as the `<type>.deleted`
 * handler of the memberships module does after a request's delete. No `<type>.deleted` handler runs: a job has no actor.
 */
export async function removeExpiredChannels(ctx: DbContext): Promise<void> {
  for (const channelType of channelTypesBelowOrganization) {
    const table = channelTables[channelType]();
    let removed = 0;
    let batch: number;
    do {
      batch = await writeTransaction(ctx, async (txCtx) => {
        const { db } = txCtx.var;
        const activeTenant = db
          .select({ id: tenantsTable.id })
          .from(tenantsTable)
          .where(and(eq(tenantsTable.id, table.tenantId), eq(tenantsTable.status, 'active')));
        const expired = and(eq(table.archived, true), lt(table.expiresAt, getIsoDate()), exists(activeTenant));
        const due = db.select({ id: table.id }).from(table).where(expired).limit(batchSize);
        // Checked on the row too: an unarchive that commits while the delete waits for the row keeps the channel.
        const deleted = await db
          .delete(table)
          .where(and(inArray(table.id, due), expired))
          .returning();
        await endBroughtAlongMembershipsOfChannels(txCtx, { channels: deleted });
        return deleted.length;
      });
      removed += batch;
    } while (batch > 0);
    if (removed) log.info('Expired channels removed', { channelType, count: removed });
  }
}
