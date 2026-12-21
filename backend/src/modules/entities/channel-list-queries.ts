// review:unreviewed

import { and, count, eq, exists, inArray, notInArray, type SQL, sql } from 'drizzle-orm';
import { type ChannelEntityType, type EntityRole, entityIdColumnName } from 'shared';
import type { UserContext } from '#/core/context';
import { channelTables } from '#/db/channel-tables.app';
import { exactTotal } from '#/db/utils/list-total';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { undeletedTenantWhere } from '#/modules/memberships/memberships-queries';
import { readableChannelsWhere } from '#/permissions/readable-rows';
import { searchFilter } from '#/utils/sql';

/** Channel list scope: all rows in an organization, another user's memberships, or the caller's own. */
export type ChannelListNarrowing =
  | {
      readsAs: 'organization';
      /** Excludes these channel ids (e.g. the caller's hidden memberships). */
      hiddenChannelIds?: string[];
    }
  | {
      readsAs: 'member';
      /** Filter to channels this user belongs to. */
      memberUserId: string;
      /** Restrict to organizations where the caller can see the target user. */
      organizationIds?: string[];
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
 * Builds the `where` clause, `sortColumns`, and exact `total` for a channel list query.
 * Uses `displayOrder` from the caller's memberships when `readsAs === 'own'`; falls back to `name` otherwise.
 */
export const channelListQuery = (ctx: UserContext, channelType: ChannelEntityType, filters: ChannelListFilters) => {
  const { db, user } = ctx.var;
  const { q, organizationId, includeArchived, narrowedBy = [] } = filters;
  const table = channelTables[channelType]();
  // Organizations match on `id`; child channels match on their organization id column.
  const organizationColumn = channelType === 'organization' ? sql`${table.id}` : sql`${table}.${sql.identifier(entityIdColumnName('organization'))}`;

  const membershipOf = (userId: string) =>
    and(eq(membershipsTable.channelType, channelType), eq(membershipsTable.channelId, table.id), eq(membershipsTable.userId, userId));

  const narrowingWhere = () => {
    switch (filters.readsAs) {
      case 'organization':
        return [filters.hiddenChannelIds?.length ? notInArray(table.id, filters.hiddenChannelIds) : undefined];
      case 'member': {
        const { memberUserId, organizationIds } = filters;
        const holdsMembership = exists(db.select({ id: membershipsTable.id }).from(membershipsTable).where(membershipOf(memberUserId)));
        return [organizationIds ? inArray(organizationColumn, organizationIds) : undefined, holdsMembership];
      }
      case 'own':
        return [inArray(table.id, filters.channelIds)];
    }
  };

  const where = and(
    readableChannelsWhere(ctx, table),
    undeletedTenantWhere(table.tenantId),
    searchFilter([table.name], q),
    includeArchived ? undefined : eq(table.archived, false),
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

  return { where, sortColumns, total: exactTotal(db.select({ total: count() }).from(table).where(where)) };
};
