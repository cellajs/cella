// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { and, inArray, ne, sql } from 'drizzle-orm';
import { appConfig, type ChannelEntityType, checkAccessPerRow, entityIdColumnName, hierarchy, isChannel, rowToCheck } from 'shared';
import type { OrgContext } from '#/core/context';
import { channelTables } from '#/db/channel-tables.app';
import { tenantWrite } from '#/db/tenant-transaction';
import { updateStamps } from '#/db/utils/stamps';
import { dispatchMutation } from '#/lib/mutation-bus';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import type { channelArchiveBodySchema } from '#/modules/entities/entities-schema';
import { accessFrom } from '#/permissions/access';
import { getValidChannel } from '#/permissions/get-valid-channel';
import type { CapturedModel } from '#/tables';
import { isoDateIn } from '#/utils/iso-date';
import { log } from '#/utils/logger';
import { TimeSpan } from '#/utils/time-span';

type ChannelRows = CapturedModel<ChannelEntityType>[];

// Updates `archived` and `expiresAt` for one channel type and dispatches `<type>.updated`; returns updated ids.
const writeArchived = async (txCtx: OrgContext, channelType: ChannelEntityType, rows: ChannelRows, archived: boolean) => {
  const table = channelTables[channelType]();
  // Archiving schedules removal via nightly retention; unarchiving clears the expiry.
  const expiresAt = archived ? isoDateIn(new TimeSpan(appConfig.retention.archivedChannelDays, 'd')) : null;
  const written: ChannelRows = await txCtx.var.db
    .update(table)
    .set({ archived, expiresAt, ...updateStamps(txCtx.var.actor.id) })
    .where(
      inArray(
        table.id,
        rows.map(({ id }) => id),
      ),
    )
    .returning();
  const writtenById = new Map(written.map((row) => [row.id, row]));
  const before = rows.filter((row) => writtenById.has(row.id));
  const after = before.map((row) => ({ ...row, ...writtenById.get(row.id) }));
  await dispatchMutation(txCtx, `${channelType}.updated`, { before, after });
  return after.map(({ id }) => id);
};

/**
 * Archives or unarchives a channel and optionally its updatable descendants (`includeDescendants`).
 * Readable descendants without update permission are returned in `refusedIds`; unreadable ones are omitted.
 * @throws AppError from `getValidChannel` for `update` (ignoring archive state).
 */
export async function archiveChannelOp(
  ctx: OrgContext,
  { channelType, channelId, includeDescendants = false, archived }: z.infer<typeof channelArchiveBodySchema> & { archived: boolean },
) {
  const { tenantId, organizationId } = ctx.var;
  const access = accessFrom(ctx);

  const { channel, changedIds, refusedIds } = await tenantWrite(
    ctx,
    async (txCtx) => {
      const tx = txCtx.var.db;
      // The type argument widens `channelType`, which is `never` in an app without a channel below the organization.
      const { entity: channel } = await getValidChannel<ChannelEntityType>(txCtx, channelId, channelType, 'update', {
        forUpdate: true,
        ignoreArchive: true,
      });

      const changedIds: string[] = [];
      const refusedIds: string[] = [];
      if (channel.archived !== archived) changedIds.push(...(await writeArchived(txCtx, channelType, [channel], archived)));
      if (!includeDescendants) return { channel, changedIds, refusedIds };

      for (const descendantType of hierarchy.getOrderedDescendants(channelType).filter(isChannel)) {
        const table = channelTables[descendantType]();
        const insideChannel = sql`${table}.${sql.identifier(entityIdColumnName(channelType))} = ${channel.id}`;
        const rows: ChannelRows = await tx
          .select()
          .from(table)
          .where(and(insideChannel, ne(table.archived, archived)));
        if (!rows.length) continue;

        const toCheck = rows.map((row) => rowToCheck(descendantType, row));
        const [reads, updates] = [checkAccessPerRow(access, 'read', toCheck), checkAccessPerRow(access, 'update', toCheck)];
        const allowed = rows.filter((row) => updates.get(row.id)?.allowed);
        refusedIds.push(...rows.filter((row) => !updates.get(row.id)?.allowed && reads.get(row.id)?.allowed).map(({ id }) => id));
        if (allowed.length) changedIds.push(...(await writeArchived(txCtx, descendantType, allowed, archived)));
      }
      return { channel, changedIds, refusedIds };
    },
    { includeDeleted: true },
  );

  // CDC delivers each changed row as the durable `channel.updated` signal.
  if (changedIds.length) invalidateCache.org(tenantId, organizationId);
  log.info(archived ? 'Channel archived' : 'Channel unarchived', { channelType, channelId: channel.id, changedIds, refusedIds });

  return { results: [], refusedIds };
}
