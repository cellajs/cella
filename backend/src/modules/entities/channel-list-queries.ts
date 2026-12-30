// review:unreviewed

import { and, eq, exists, inArray, notInArray, type SQL, sql } from 'drizzle-orm';
import type { ChannelEntityType, EntityRole } from 'shared';
import type { UserContext } from '#/core/context';
import { channelTables } from '#/db/channel-tables.gen';
import { cappedTotal } from '#/db/utils/list-total';
import { organizationColumnOf } from '#/modules/entities/entities-queries';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { undeletedTenantWhere } from '#/modules/memberships/memberships-queries';
import { accessFrom } from '#/permissions/access';
import { readableMembershipsWhere } from '#/permissions/readable-people';
import { readableChannelsWhere } from '#/permissions/readable-rows';
import { searchWhere } from '#/utils/text-search-where';

/** Channel list scope: all rows in an organization, another user's memberships, or the caller's own. */
export type ChannelListNarrowing =
  | {
      readsAs: 'organization';
      /** Excludes these channel ids (e.g. the caller's hidden memberships). */
      hiddenChannelIds?: string[];
    }
  | {
      readsAs: 'member';
      /** Filter to channels where the caller may read this user's membership. */
      memberUserId: string;
      /** Restrict to organizations where the caller can see the target user. */
      organizationIds: string[];
    }
  | {
      readsAs: 'own';
      /** Caller's membership channel ids to include (from `ownChannelIds`). */
      channelIds: string[];
    };

/** Row filters for a channel list query, applied on top of read permissions. */
export type ChannelListFilters = {
  q?: string;
  organizationId?: string;
  /** Include archived channels. Defaults to false. */
  includeArchived?: boolean;
  /** List archived channels alone, whatever `includeArchived` says. Defaults to false. */
  onlyArchived?: boolean;
  /** Additional caller-supplied SQL conditions (e.g. parent channel filter). */
  narrowedBy?: (SQL | undefined)[];
} & ChannelListNarrowing;

/** Returns the caller's channel ids of `channelType` from `ctx.var.memberships`. */
export const ownChannelIds = (
  ctx: UserContext,
  channelType: ChannelEntityType,
  { role, excludeHidden }: { role?: EntityRole; excludeHidden?: boolean },
) =>
  ctx.var.memberships
    .filter((membership) => membership.channelType === channelType && (!role || membership.role === role) && !(excludeHidden && membership.hidden))
    .map(({ channelId }) => channelId);

/** Returns the caller's hidden channel ids of `channelType`. */
export const hiddenChannelIds = (ctx: UserContext, channelType: ChannelEntityType) =>
  ctx.var.memberships.filter((membership) => membership.channelType === channelType && membership.hidden).map(({ channelId }) => channelId);

/**
 * Builds the `where` clause, `sortColumns`, and `total` source for a channel list query.
 * Uses `displayOrder` from the caller's memberships when `readsAs === 'own'`; falls back to `name` otherwise.
 */
export function channelListQuery(ctx: UserContext, channelType: ChannelEntityType, filters: ChannelListFilters) {
  const { db, user } = ctx.var;
  const { q, organizationId, includeArchived, onlyArchived, narrowedBy = [] } = filters;
  const table = channelTables[channelType]();
  const organizationColumn = organizationColumnOf(channelType);

  const membershipOf = (userId: string) =>
    and(eq(membershipsTable.channelType, channelType), eq(membershipsTable.channelId, table.id), eq(membershipsTable.userId, userId));

  const narrowingWhere = () => {
    switch (filters.readsAs) {
      case 'organization':
        return [filters.hiddenChannelIds?.length ? notInArray(table.id, filters.hiddenChannelIds) : undefined];
      case 'member': {
        const { memberUserId, organizationIds } = filters;
        // A caller may read a channel and not its people: such a channel stays out of another user's list.
        const readable = and(membershipOf(memberUserId), readableMembershipsWhere(accessFrom(ctx), organizationIds));
        const holdsReadableMembership = exists(db.select({ id: membershipsTable.id }).from(membershipsTable).where(readable));
        return [inArray(organizationColumn, organizationIds), holdsReadableMembership];
      }
      case 'own':
        return [inArray(table.id, filters.channelIds)];
    }
  };

  const where = and(
    readableChannelsWhere(ctx, table),
    undeletedTenantWhere(organizationColumn),
    searchWhere([table.name], q),
    onlyArchived ? eq(table.archived, true) : includeArchived ? undefined : eq(table.archived, false),
    organizationId ? eq(organizationColumn, organizationId) : undefined,
    ...narrowingWhere(),
    ...narrowedBy,
  );

  const menuOrder = db.select({ displayOrder: membershipsTable.displayOrder }).from(membershipsTable).where(membershipOf(user.id));
  const sortColumns = {
    id: table.id,
    name: table.name,
    createdAt: table.createdAt,
    displayOrder: filters.readsAs === 'own' ? sql`(${menuOrder})` : table.name,
  };

  return { where, sortColumns, total: cappedTotal(db, db.select({ id: table.id }).from(table).where(where)) };
}
