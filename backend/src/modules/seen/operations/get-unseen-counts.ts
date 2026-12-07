import type { SQL } from 'drizzle-orm';
import { appConfig, isSwitchOn, type SeenTrackedProductType, seenGroupingChannelTypes } from 'shared';
import type { UserContext } from '#/core/context';
import { tenantRead } from '#/db/tenant-context';
import { findUnseenCountsByUser, seenWindowStart } from '#/modules/seen/seen-queries';
import { accessFrom } from '#/permissions/access';
import { hasNoReadScope, resolveCollectionReadFilter } from '#/permissions/collection-scope';
import { buildCollectionReadWhere } from '#/permissions/row-predicates';
import { getEntityTable } from '#/tables';

/**
 * The user's unseen counts per home channel and product type, `{}` without memberships. Only rows the user may read
 * count: live, published, inside the seen window and newer than the user's membership of the row's home channel, so a
 * new member starts with no backlog. The client mirrors no membership cutoff: its deltas count only rows newer than its
 * last recount.
 */
export async function getUnseenCountsOp(ctx: UserContext) {
  const { user, memberships } = ctx.var;
  const access = accessFrom(ctx);

  // No memberships means no channels to badge: administrator bypass widens rows inside an organization, not the organization set.
  if (memberships.length === 0) return {};
  // A tenant whose sign-in policy refuses the session holds no binding: its memberships badge nothing.
  const admitted = new Set(ctx.var.actor.bindings.map((binding) => binding.organizationId));

  // Read scopes are org-scoped, so counts run per org, and inside a tenant read because entity tables have row-level security.
  const windowStart = Date.parse(seenWindowStart());
  const orgGroups = new Map<string, { id: string; cutoff: string }[]>();
  for (const m of memberships) {
    if (!admitted.has(m.organizationId)) continue;
    const channels = orgGroups.get(m.organizationId) ?? [];
    const cutoff = new Date(Math.max(windowStart, Date.parse(m.createdAt))).toISOString();
    // A user holds one membership per channel, so each channel is listed once.
    if (seenGroupingChannelTypes.has(m.channelType)) channels.push({ id: m.channelId, cutoff });
    orgGroups.set(m.organizationId, channels);
  }

  const results: Record<string, Record<string, number>> = {};

  for (const [organizationId, channels] of orgGroups) {
    const scopeWhereByType: Partial<Record<SeenTrackedProductType, SQL>> = {};
    const readableTypes: SeenTrackedProductType[] = [];

    for (const productType of appConfig.seenTrackedProductTypes) {
      // No badge counts the rows of a product that is switched off.
      if (!isSwitchOn({ product: productType })) continue;
      const readFilter = resolveCollectionReadFilter(access, productType, organizationId);
      // A type the user reads no row of runs no count query.
      if (hasNoReadScope(readFilter)) continue;
      readableTypes.push(productType);
      scopeWhereByType[productType] = buildCollectionReadWhere(readFilter, getEntityTable(productType), access, organizationId);
    }
    if (readableTypes.length === 0) continue;

    // The route has no tenant guard: each organization's rows are read as its own tenant.
    const unseenRows = await tenantRead(
      ctx,
      (readCtx) => findUnseenCountsByUser(readCtx, { userId: user.id, channels, productTypes: readableTypes, scopeWhereByType }),
      { organizationId },
    );

    for (const row of unseenRows) {
      if (!results[row.channelId]) results[row.channelId] = {};
      results[row.channelId][row.productType] = row.unseenCount;
    }
  }

  return results;
}
