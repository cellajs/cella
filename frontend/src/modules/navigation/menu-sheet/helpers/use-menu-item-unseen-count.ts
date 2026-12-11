// review status:unreviewed

import { useQuery } from '@tanstack/react-query';
import { seenGroupingChannelTypes } from 'shared';
import { menuOrganizations, organizationSections } from '~/modules/navigation/menu-sheet/helpers/menu-organizations';
import { menuGroup } from '~/modules/navigation/menu-sheet/helpers/menu-rows';
import { useMenu } from '~/modules/navigation/menu-sheet/helpers/use-menu';
import type { UserMenu, UserMenuItem } from '~/modules/navigation/types';
import { unseenCountsQueryOptions } from '~/modules/seen/query';
import { sumUnseenCounts, useUnseenCount } from '~/modules/seen/use-unseen-count';
import { useUserStore } from '~/modules/user/user-store';

export const menuUnseenChannelIds = (item: UserMenuItem, includeSubmenu: boolean) => [
  ...(seenGroupingChannelTypes.has(item.entityType) && !item.membership.muted ? [item.id] : []),
  ...(includeSubmenu ? (item.submenu ?? []).filter((sub) => !sub.membership.muted && menuGroup(sub) === 'active').map((sub) => sub.id) : []),
];

/** Active rows only: the counts of hidden and archived rows stay on their toggle. */
export const activeUnseenChannelIds = (items: UserMenuItem[]) =>
  items.filter((item) => menuGroup(item) === 'active').flatMap((item) => menuUnseenChannelIds(item, true));

/** @public */
export const organizationUnseenChannelIds = (organization: UserMenuItem, menu: UserMenu) => [
  ...menuUnseenChannelIds(organization, false),
  ...organizationSections(organization, menu).flatMap(({ items }) => activeUnseenChannelIds(items)),
];

/** Adds the sub-rows' counts while `submenuShown` is false, when the sub-rows are off screen. */
export const useMenuItemUnseenCount = (item: UserMenuItem, submenuShown: boolean) => useUnseenCount(menuUnseenChannelIds(item, !submenuShown));

/** Read off the menu: each organization's total matches what its menu sheet shows. */
export const useOrganizationUnseenCounts = (menu: UserMenu) => {
  const { data: unseenCounts } = useQuery(unseenCountsQueryOptions());

  const counts = new Map<string, number>();
  if (!unseenCounts) return counts;

  for (const organization of menuOrganizations(menu)) {
    const count = sumUnseenCounts(unseenCounts, organizationUnseenChannelIds(organization, menu));
    if (count) counts.set(organization.id, count);
  }
  return counts;
};

export const useTotalUnseenCount = () => {
  const userId = useUserStore((state) => state.user?.id);
  const { menu } = useMenu(userId);
  return useUnseenCount(Object.values(menu).flatMap((items) => activeUnseenChannelIds(items)));
};
