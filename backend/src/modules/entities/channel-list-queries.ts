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

/** Whose channels a list holds: every row of one organization, another user's, or the caller's own. */
export type ChannelListNarrowing =
  | {
      readsAs: 'organization';
      /** Leaves these channels out: the caller's hidden memberships on a list beyond their memberships. */
      hiddenChannelIds?: string[];
    }
  | {
      readsAs: 'member';
      /** Only the channels this user holds a membership in. */
      memberUserId: string;
      /** Only rows in these organizations: where the caller sees the listed user. */
      organizationIds?: string[];
    }
  | {
      readsAs: 'own';
      /** Only these channels, out of the caller's memberships (`ownChannelIds`). */
      channelIds: string[];
    };

/** A channel list's row filters, on top of the rows the caller reads. */
export type ChannelListFilters = {
  q?: string;
  /** Only rows of this organization. */
  organizationId?: string;
  /** Also lists archived channels; without it a list holds unarchived ones alone. */
  includeArchived?: boolean;
  /** The list's own narrowing, such as to a parent channel. */
  narrowedBy?: (SQL | undefined)[];
} & ChannelListNarrowing;

/** The caller's channels of one type in `ctx.var.memberships`, which holds the tenants serving them now. */
export const ownChannelIds = (
  ctx: UserContext,
  channelType: ChannelEntityType,
  { role, excludeHidden }: { role?: EntityRole; excludeHidden?: boolean },
) =>
  ctx.var.memberships
    .filter((membership) => membership.channelType === channelType && (!role || membership.role === role) && !(excludeHidden && membership.hidden))
    .map(({ channelId }) => channelId);

/** The caller's hidden channels of one type, which a list beyond their memberships leaves out under `excludeHidden`. */
export const hiddenChannelIds = (ctx: UserContext, channelType: ChannelEntityType) =>
  ctx.var.memberships.filter((membership) => membership.channelType === channelType && membership.hidden).map(({ channelId }) => channelId);

/**
 * The row filter, exact total and sort columns of a list of one channel type; the list adds its select, order and page.
 * A row is one `getValidChannel` admits for a read, in a tenant that is not deleted, narrowed by `filters`.
 * `displayOrder` is the caller's own menu order: a list that holds rows beyond their memberships orders by name.
 */
export const channelListQuery = (ctx: UserContext, channelType: ChannelEntityType, filters: ChannelListFilters) => {
  const { db, user } = ctx.var;
  const { q, organizationId, includeArchived, narrowedBy = [] } = filters;
  const table = channelTables[channelType]();
  // An organization row is its own organization; a channel below it names its organization in a column.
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
