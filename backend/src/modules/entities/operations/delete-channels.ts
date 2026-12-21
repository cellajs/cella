// review:unreviewed

import { and, eq, inArray, sql } from 'drizzle-orm';
import { type ChannelEntityType, entityIdColumnName } from 'shared';
import type { OrgContext } from '#/core/context';
import { channelTables } from '#/db/channel-tables.app';
import { tenantWrite } from '#/db/tenant-transaction';
import { dispatchMutation } from '#/lib/mutation-bus';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { splitByPermission } from '#/permissions/split-by-permission';
import type { CapturedModel } from '#/tables';
import { log } from '#/utils/logger';

/**
 * Deletes deletable channels of `channelType` below organization and dispatches `<type>.deleted`; non-deletable ids are returned in `refusedIds`.
 * Organizations are deleted via `deleteOrganizationsOp`.
 * @throws AppError 403 from `splitByPermission` when no channel can be deleted.
 */
export async function deleteChannelsOp(ctx: OrgContext, channelType: ChannelEntityType, ids: string[]) {
  const { tenantId, organizationId, actor } = ctx.var;
  const { allowedIds, refusedIds } = await splitByPermission(ctx, 'delete', channelType, ids);

  const table = channelTables[channelType]();
  // Defense-in-depth org scope check alongside permission split and RLS.
  const inOrganization = sql`${table}.${sql.identifier(entityIdColumnName('organization'))} = ${organizationId}`;
  await tenantWrite(ctx, async (txCtx) => {
    const deleted = await txCtx.var.db
      .delete(table)
      .where(and(inArray(table.id, allowedIds), eq(table.tenantId, tenantId), inOrganization))
      .returning();
    // Narrow return type because Drizzle cannot correlate generic `table` with `channelType`.
    await dispatchMutation(txCtx, `${channelType}.deleted`, { before: deleted as CapturedModel<ChannelEntityType>[] });
  });

  // Invalidate user cache so subsequent requests drop deleted channel memberships.
  if (actor.kind === 'user') invalidateCache.user(actor.id);
  log.info('Channels deleted', { channelType, ids: allowedIds, refusedIds });
  return { results: [], refusedIds };
}
