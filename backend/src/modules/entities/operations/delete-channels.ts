// review status:unreviewed

import { and, eq, inArray, sql } from 'drizzle-orm';
import { type ChannelEntityType, entityIdColumnName } from 'shared';
import type { OrgContext } from '#/core/context';
import { channelTables } from '#/db/channel-tables.app';
import { tenantWrite } from '#/db/tenant-transaction';
import { dispatchMutation } from '#/lib/mutation-bus';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { splitByPermission } from '#/permissions/split-by-permission';
import type { TrackedModel } from '#/tables';
import { log } from '#/utils/logger';

/**
 * Deletes the channels of one type below the organization that the caller may delete, with everything in them; the
 * rest are in `refusedIds`. The delete and its `<type>.deleted` handlers commit together.
 * An organization is deleted through its tenant (`deleteOrganizationsOp`), never here.
 * @throws The 403 of `splitByPermission` when the caller may delete none.
 */
export async function deleteChannelsOp(ctx: OrgContext, channelType: ChannelEntityType, ids: string[]) {
  const { tenantId, organizationId, actor } = ctx.var;
  const { allowedIds, refusedIds } = await splitByPermission(ctx, 'delete', channelType, ids);

  const table = channelTables[channelType]();
  // Redundant with the split and with RLS on purpose, as `requestOrganizationWhere` is on a product table.
  const inOrganization = sql`${table}.${sql.identifier(entityIdColumnName('organization'))} = ${organizationId}`;
  await tenantWrite(ctx, async (txCtx) => {
    const deleted = await txCtx.var.db
      .delete(table)
      .where(and(inArray(table.id, allowedIds), eq(table.tenantId, tenantId), inOrganization))
      .returning();
    // `table` is the table of `channelType`, a link the signature cannot state.
    await dispatchMutation(txCtx, `${channelType}.deleted`, { before: deleted as TrackedModel<ChannelEntityType>[] });
  });

  // The caller's next request reads their memberships without the deleted channels'.
  if (actor.kind === 'user') invalidateCache.user(actor.id);
  log.info('Channels deleted', { channelType, ids: allowedIds, refusedIds });
  return { results: [], refusedIds };
}
