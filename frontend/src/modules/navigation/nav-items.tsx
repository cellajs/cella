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

/** The main navigation items, in the nav bars and as floating buttons on mobile. */
export const navItems = [
  // Leads only a nav bar of organization buttons; elsewhere the menu header links home. Whichever leads carries the brand intro and loader.
  { id: 'home', type: 'base', icon: AppIcon, href: '/home', iconOverride: AppNavLoader },
  // Drawn by the rail at the end of its organization buttons, which no bar lists; a press is handled as any link's
  { id: 'organizations', type: 'hidden', icon: EllipsisIcon, href: '/organizations' },
  // A menu per organization opens on one of them, so a count across them would not match what it shows
  {
    id: 'menu',
    type: 'base',
    icon: MenuIcon,
    sheet: () => <MenuSheet />,
    iconOverride: AppNavLoader,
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
    iconOverride: AccountNavIcon,
  },
] as const;

/** The nav bar's buttons on desktop and phones: `appConfig.navigation.items`, else every base item but home, then the footer items. */
export const barItemIds: readonly NavItemId[] =
  appConfig.navigation.items ??
  navItems.filter((item: NavItem) => (item.type === 'base' && item.id !== 'home') || item.type === 'footer').map(({ id }) => id);

/**
 * The buttons `ids` names, in order, for a nav bar. With `lead` the first carries the brand intro and loader and no
 * other does; a listed home draws `HomeIcon`, which leaves the brand mark to the lead.
 */
export const barNavItemsFor = (ids: readonly NavItemId[], lead: boolean): NavItem[] =>
  ids.map((id, index) => {
    const navItem: NavItem = navItems.find((item) => item.id === id)!;
    const loads = navItem.iconOverride === AppNavLoader;
    const iconOverride = lead && index === 0 ? (navItem.iconOverride ?? AppNavLoader) : loads ? undefined : navItem.iconOverride;
    return { ...navItem, icon: id === 'home' ? HomeIcon : navItem.icon, iconOverride };
  });
