import { appConfig, isSwitchOn, seenGroupingChannelTypes } from 'shared';
import type { UserContext } from '#/core/context';
import { tenantRead } from '#/db/tenant-transaction';
import { findUnseenCountsByUser, seenWindowStart } from '#/modules/seen/seen-queries';
import { listedProductsWhere } from '#/permissions/readable-rows';
import { getEntityTable } from '#/tables';

/** The user's unseen counts per home channel and product type; only rows the user may read count. */
export async function getUnseenCountsOp(ctx: UserContext) {
  const { user, memberships } = ctx.var;

  // Without memberships there is nothing to badge, also for a system admin: the bypass adds no organization.
  if (memberships.length === 0) return {};

  // Read grants hold inside one organization: counts run per organization.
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
    const productTypes = appConfig.seenTrackedProductTypes.filter((productType) => isSwitchOn({ product: productType }));
    if (productTypes.length === 0) continue;

    // The route has no tenant guard: each organization's rows are read as its own tenant.
    const unseenRows = await tenantRead(
      ctx,
      (readCtx) => {
        const readableWhereByType = Object.fromEntries(productTypes.map((type) => [type, listedProductsWhere(readCtx, getEntityTable(type))]));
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
