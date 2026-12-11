// review status:unreviewed

import { type StaticDataRouteOption, useRouterState } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { useBodyClass } from '~/hooks/use-body-class';
import { useBreakpointAbove, useBreakpointBelow } from '~/hooks/use-breakpoints';
import { settledAfterMountMs, useDelayedFlag } from '~/hooks/use-delayed-flag';
import { sheeter, useSheeter } from '~/modules/common/sheeter/use-sheeter';
import { FloatingNav, type FloatingNavItem } from '~/modules/navigation/floating-nav/floating-nav';
import { BottomBarNavItemButton } from '~/modules/navigation/nav-buttons';
import { barItemIds, barNavItemsFor, navItems } from '~/modules/navigation/nav-items';
import { closeNavSheet, navSheetId } from '~/modules/navigation/nav-sheet';
import { navigationStore, useNavigationStore } from '~/modules/navigation/navigation-store';
import { SidebarNav } from '~/modules/navigation/sidebar-nav';
import { openNavItemSheet, useTriggerNavItem } from '~/modules/navigation/trigger-nav-item';
import type { NavItem, NavItemId } from '~/modules/navigation/types';

const { navBar } = appConfig.navigation;

type FloatingNavConfig = { left: NavItemId[]; right: NavItemId[]; ownerPathname?: string };

/** `ownerPathname` resets the floating nav when the page changes. */
const serializeFloatingNavConfig = (matches: { pathname: string; staticData: StaticDataRouteOption }[]) => {
  const left = new Set<NavItemId>();
  const right = new Set<NavItemId>();
  for (const { staticData } of matches) {
    if (staticData.floatingNavButtons?.left) left.add(staticData.floatingNavButtons.left);
    if (staticData.floatingNavButtons?.right) right.add(staticData.floatingNavButtons.right);
  }
  const ownerPathname = matches.findLast((match) => match.staticData.floatingNavButtons)?.pathname;
  return JSON.stringify({ left: [...left], right: [...right], ownerPathname } satisfies FloatingNavConfig);
};

// In `barItemIds` order; the template's default leaves out home because the menu header links home
const barNavItems = barNavItemsFor(barItemIds, true);

function BottomBarNav() {
  const hasStarted = useDelayedFlag(true, settledAfterMountMs);
  const navSheetOpen = useNavigationStore((state) => state.navSheetOpen);
  const floatingNavActive = useNavigationStore((state) => state.floatingNavActive);

  if (floatingNavActive) return null;

  return (
    <nav
      id="bottom-bar-nav"
      data-toggles-sheet={navSheetId}
      data-started={hasStarted}
      className="chrome-hidden:translate-y-full bg-sidebar focus-view:hidden fixed bottom-0 z-100 w-full pb-[env(safe-area-inset-bottom,0px)] shadow-xs transition-transform ease-out select-none [-webkit-touch-callout:none] data-[started=false]:translate-y-full"
    >
      <ul className="flex w-full justify-between px-2 py-1">
        {barNavItems.map((navItem) => (
          <li key={navItem.id}>
            <BottomBarNavItemButton navItem={navItem} isActive={navSheetOpen === navItem.id} />
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function AppNav() {
  const { t } = useTranslation();
  const triggerNavItem = useTriggerNavItem();
  const isMobile = useBreakpointBelow('sm');
  const isDesktop = useBreakpointAbove('2xl');

  const navSheetOpen = useNavigationStore((state) => state.navSheetOpen);
  const keepOpenPreference = useNavigationStore((state) => state.keepOpenPreference);
  const setKeepNavOpen = useNavigationStore((state) => state.setKeepNavOpen);
  const keepNavOpen = useNavigationStore((state) => state.keepNavOpen);
  const navSheetExists = useSheeter((state) => state.sheets.some((sheet) => sheet.id === navSheetId && sheet.open));

  useBodyClass({ 'keep-nav-open': keepNavOpen });
  useBodyClass({ 'nav-sheet-open': navSheetExists });

  // Without a nav bar, the menu stays beside the page on screens above a phone and ignores `keepOpenPreference`
  const isMenuAlwaysOpen = !navBar && !isMobile;

  useEffect(() => {
    // A screen too narrow to pin closes the pinned sheet, which would otherwise cover the page
    if (!(isMenuAlwaysOpen || isDesktop) && navigationStore.getState().keepNavOpen) closeNavSheet();
    const shouldPin = (isMenuAlwaysOpen || (isDesktop && keepOpenPreference)) && !!navSheetOpen;
    if (navigationStore.getState().keepNavOpen !== shouldPin) setKeepNavOpen(shouldPin);
    if (!!sheeter.getState().get(navSheetId)?.pinned !== shouldPin) sheeter.getState().update(navSheetId, { pinned: shouldPin });
  }, [isMenuAlwaysOpen, isDesktop, keepOpenPreference, navSheetOpen, setKeepNavOpen]);

  // Reopens the menu after another nav sheet on top of it closes
  useEffect(() => {
    if (!isMenuAlwaysOpen || navSheetOpen) return;
    openNavItemSheet('menu', { current: null });
  }, [isMenuAlwaysOpen, navSheetOpen]);

  // A string select: selecting `matches`, new objects on every router write, would re-render on each URL change.
  const floatingNavConfigJson = useRouterState({ select: (state) => serializeFloatingNavConfig(state.matches) });
  const floatingNavConfig: FloatingNavConfig = JSON.parse(floatingNavConfigJson);
  // Without a nav bar the floating menu button is the way into the navigation on every page
  if (!navBar && !floatingNavConfig.left.includes('menu')) floatingNavConfig.left.unshift('menu');
  const floatingItems: FloatingNavItem[] = [];

  if (isMobile) {
    for (const direction of ['left', 'right'] as const) {
      for (const id of floatingNavConfig[direction]) {
        const navItem: NavItem | undefined = navItems.find((item) => item.id === id);
        if (!navItem) continue;
        const mark = navItem.mark && <navItem.mark className="right-0 bottom-0" />;
        floatingItems.push({ id, icon: navItem.icon, ariaLabel: t(`c:${id}`), onClick: () => triggerNavItem(id), direction, mark });
      }
    }
  }

  return (
    <>
      <FloatingNav items={floatingItems} resetTrigger={floatingNavConfig.ownerPathname} />
      {navBar && isMobile && <BottomBarNav />}
      {navBar && !isMobile && <SidebarNav />}
      {/* Without a nav bar the open menu takes its place: this pushes the page aside by the menu's width */}
      {isMenuAlwaysOpen && <div data-slot="sidebar-spacer" className="focus-view:hidden w-nav-sheet shrink-0" />}
    </>
  );
}
