// review:unreviewed

import type { MembershipBase } from 'sdk';
import { appConfig, type ChannelEntityType, menuSections } from 'shared';
import { getChannelListQuery } from '~/lib/entity-modules';
import type { EnrichedChannel } from '~/modules/entities/types';
import { findMembership, getCachedMemberships } from '~/modules/me/memberships-cache';
import { buildMenu } from '~/modules/navigation/menu-sheet/helpers/build-menu';
import type { UserMenu, UserMenuItem } from '~/modules/navigation/types';
import { listRows } from '~/query/lists/list-data';
import { queryClient } from '~/query/query-client';
import type { ChannelListParams } from '~/query/types';

export const menuEntityTypes = Array.from(
  new Set(menuSections.flatMap(({ entityType, nestedType }) => (nestedType ? [entityType, nestedType] : [entityType]))),
);

/** The params of every menu list read: the fetch and the read from cache must use one key. */
export const menuListParams = (userId: string): ChannelListParams => ({ memberUserId: userId, includeArchived: true });

/** Joins one entity type's list query `data` with `memberships`, dropping entities the user is no member of. */
export const menuItemsFromList = (data: unknown, memberships: MembershipBase[]): UserMenuItem[] =>
  listRows<EnrichedChannel>(data).flatMap((item) => {
    const membership = findMembership(memberships, item.id);
    return membership ? [{ ...item, membership }] : [];
  });

export function buildMenuFromCache(userId: string): UserMenu {
  const memberships = getCachedMemberships() ?? [];
  const byType = new Map<ChannelEntityType, UserMenuItem[]>();

  for (const entityType of menuEntityTypes) {
    const listQuery = getChannelListQuery(entityType);
    const data = listQuery ? queryClient.getQueryData(listQuery(menuListParams(userId)).queryKey) : undefined;
    byType.set(entityType, menuItemsFromList(data, memberships));
  }

  return buildMenu(byType, appConfig.menuStructure);
}
