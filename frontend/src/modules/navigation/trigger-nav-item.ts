// review status:unreviewed

import { useNavigate, useRouter } from '@tanstack/react-router';
import type { RefObject } from 'react';
import { appConfig } from 'shared';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { buildMenuFromCache } from '~/modules/navigation/menu-sheet/helpers/build-menu-from-cache';
import { menuOrganizations, openOrganizationLobby, pickMenuOrganization } from '~/modules/navigation/menu-sheet/helpers/menu-organizations';
import { navItems } from '~/modules/navigation/nav-items';
import { closeNavSheet, openNavSheet } from '~/modules/navigation/nav-sheet';
import { navigationStore } from '~/modules/navigation/navigation-store';
import type { NavItem, NavItemId, UserMenuItem } from '~/modules/navigation/types';
import { getCurrentUser } from '~/modules/user/user-store';
import { getRouteOrganizationId } from '~/query/lists/org-tenant-ids';
import { scrollBehavior } from '~/utils/reduced-motion';

type TriggerRef = RefObject<HTMLButtonElement | null>;
type MenuOrganization = Pick<UserMenuItem, 'id' | 'name' | 'slug' | 'tenantId'>;

function phoneMenuOrganization() {
  if (appConfig.navigation.menu !== 'perOrganization') return undefined;
  const organizations = menuOrganizations(buildMenuFromCache(getCurrentUser().id));
  return pickMenuOrganization(organizations, false, [getRouteOrganizationId(), navigationStore.getState().lastOrganizationId]);
}

/** Opens a nav item's sheet; the menu's shows `organization` alone. */
export function openNavItemSheet(id: NavItemId, triggerRef: TriggerRef, organization?: MenuOrganization) {
  const navItem: NavItem | undefined = navItems.find((item) => item.id === id);
  if (navItem?.sheet) openNavSheet(id, navItem.sheet(), triggerRef, { organization });
}

/** Opens the organization's menu sheet, over its lobby when the page is another organization's; a second press closes it. */
export function openOrganizationMenu(organization: MenuOrganization, triggerRef: TriggerRef) {
  const { navSheetOpen, navSheetOrganizationId } = navigationStore.getState();
  if (navSheetOpen === 'menu' && navSheetOrganizationId === organization.id) return closeNavSheet();

  openNavItemSheet('menu', triggerRef, organization);
  openOrganizationLobby(organization);
}

/** A nav item press: runs its action, follows its link or toggles its sheet. */
export function useTriggerNavItem() {
  const navigate = useNavigate();
  const router = useRouter();
  const isMobile = useBreakpointBelow('sm');

  return (id: NavItemId, ref?: TriggerRef) => {
    const triggerRef = ref || { current: document.activeElement instanceof HTMLButtonElement ? document.activeElement : null };
    const { navSheetOpen, navSheetOrganizationId, keepNavOpen } = navigationStore.getState();

    // On desktop the menu button turns a one-organization sheet into the full menu; a phone's menu holds the switcher
    if (id === navSheetOpen && (isMobile || !navSheetOrganizationId)) return closeNavSheet();

    const navItem: NavItem | undefined = navItems.find((item) => item.id === id);
    if (!navItem) return;

    if (navItem.action) return navItem.action(triggerRef);

    if (navItem.href) {
      if (!keepNavOpen) closeNavSheet();
      // Already on that page: the press scrolls back to the top
      if (router.state.location.pathname === navItem.href) return window.scrollTo({ top: 0, behavior: scrollBehavior() });
      return navigate({ to: navItem.href });
    }

    // Only a phone's menu opens on an organization: a wider screen keeps the organization beside its rail button
    openNavItemSheet(id, triggerRef, id === 'menu' && isMobile ? phoneMenuOrganization() : undefined);
  };
}
