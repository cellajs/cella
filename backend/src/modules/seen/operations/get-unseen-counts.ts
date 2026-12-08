import { appConfig, isSwitchOn, seenGroupingChannelTypes } from 'shared';
import type { UserContext } from '#/core/context';
import { tenantRead } from '#/db/tenant-context';
import { findUnseenCountsByUser, seenWindowStart } from '#/modules/seen/seen-queries';
import { readableRowsWhere } from '#/permissions/readable-rows';
import { getEntityTable } from '#/tables';

/**
 * The user's unseen counts per home channel and product type, `{}` without memberships. Only rows the user may read
 * count: live, published, inside the seen window and newer than the user's membership of the row's home channel, so a
 * new member starts with no backlog. The client mirrors no membership cutoff: its deltas count only rows newer than its
 * last recount.
 */
export async function getUnseenCountsOp(ctx: UserContext) {
  const { user, memberships } = ctx.var;

  // No memberships means no channels to badge: administrator bypass widens rows inside an organization, not the organization set.
  if (memberships.length === 0) return {};

  // Read grants hold inside one organization: counts run per org, and inside a tenant read because entity tables have row-level security.
  const windowStart = Date.parse(seenWindowStart());
  const orgGroups = new Map<string, { id: string; cutoff: string }[]>();
  for (const m of memberships) {
    const channels = orgGroups.get(m.organizationId) ?? [];
    const cutoff = new Date(Math.max(windowStart, Date.parse(m.createdAt))).toISOString();
    // A user holds one membership per channel, so each channel is listed once.
    if (seenGroupingChannelTypes.has(m.channelType)) channels.push({ id: m.channelId, cutoff });
    orgGroups.set(m.organizationId, channels);
  }

  const results: Record<string, Record<string, number>> = {};

  for (const [organizationId, channels] of orgGroups) {
    // No badge counts the rows of a product that is switched off.
    const productTypes = appConfig.seenTrackedProductTypes.filter((productType) => isSwitchOn({ product: productType }));
    if (productTypes.length === 0) continue;

    // The route has no tenant guard: each organization's rows are read as its own tenant.
    const unseenRows = await tenantRead(
      ctx,
      (readCtx) => {
        const readableWhereByType = Object.fromEntries(productTypes.map((type) => [type, readableRowsWhere(readCtx, getEntityTable(type)).where]));
        return findUnseenCountsByUser(readCtx, { userId: user.id, channels, productTypes, readableWhereByType });
      },
      { organizationId },
    );

    for (const row of unseenRows) {
      if (!results[row.channelId]) results[row.channelId] = {};
      results[row.channelId][row.productType] = row.unseenCount;
    }
  }

  return results;
}
