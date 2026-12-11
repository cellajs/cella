// review status:unreviewed

import { BellIcon, EllipsisIcon, HomeIcon, MenuIcon, SearchIcon, UserIcon } from 'lucide-react';
import { appConfig } from 'shared';
import { AccountNavIcon } from '~/modules/navigation/account-nav-icon';
import { AccountSheet } from '~/modules/navigation/account-sheet';
import { AppIcon, AppNavLoader } from '~/modules/navigation/app-nav-loader';
import { MenuSheet } from '~/modules/navigation/menu-sheet/menu-sheet';
import { OfflineNavMark } from '~/modules/navigation/offline-mark';
import { startSearchAction } from '~/modules/navigation/start-search-action';
import type { NavItem, NavItemId } from '~/modules/navigation/types';
import { NotificationsSheet } from '~/modules/notification/notifications-sheet';
import { UnreadNavBadge } from '~/modules/notification/unread-nav-badge';
import { UnseenNavBadge } from '~/modules/seen/unseen-nav-badge';

export const navItems = [
  // Heads the bar only beside organization buttons; elsewhere the menu header links home
  { id: 'home', type: 'base', icon: AppIcon, href: '/home', iconComponent: AppNavLoader },
  // No bar lists it: the rail draws it after the organization buttons
  { id: 'organizations', type: 'hidden', icon: EllipsisIcon, href: '/organizations' },
  // A menu per organization shows one organization: a count across all of them would not match it
  {
    id: 'menu',
    type: 'base',
    icon: MenuIcon,
    sheet: () => <MenuSheet />,
    iconComponent: AppNavLoader,
    badge: appConfig.navigation.menu === 'all' ? UnseenNavBadge : undefined,
    mark: OfflineNavMark,
  },
  { id: 'search', type: 'base', icon: SearchIcon, action: startSearchAction },
  // Mentions and addressed activity; ambient posts stay on the menu badge above.
  { id: 'notifications', type: 'base', icon: BellIcon, sheet: () => <NotificationsSheet />, badge: UnreadNavBadge },
  {
    id: 'account',
    type: 'base',
    icon: UserIcon,
    sheet: () => <AccountSheet />,
    iconComponent: AccountNavIcon,
  },
] as const;

export const barItemIds: readonly NavItemId[] =
  appConfig.navigation.items ??
  navItems.filter((item: NavItem) => (item.type === 'base' && item.id !== 'home') || item.type === 'footer').map(({ id }) => id);

/** With `lead` the first button alone carries the brand intro and loader. */
export const barNavItemsFor = (ids: readonly NavItemId[], lead: boolean): NavItem[] =>
  ids.flatMap((id, index) => {
    const navItem: NavItem | undefined = navItems.find((item) => item.id === id);
    if (!navItem) return [];
    const loads = navItem.iconComponent === AppNavLoader;
    const iconComponent = lead && index === 0 ? (navItem.iconComponent ?? AppNavLoader) : loads ? undefined : navItem.iconComponent;
    return [{ ...navItem, icon: id === 'home' ? HomeIcon : navItem.icon, iconComponent }];
  });
