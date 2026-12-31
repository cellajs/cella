// review:unreviewed

import { type AnyRoute, redirect, useNavigate, useRouterState } from '@tanstack/react-router';
import { useEffect, useEffectEvent } from 'react';
import { appConfig } from 'shared';
import type { SlotToolsConfig } from 'shared/tools-config';
import { isRecord } from 'shared/utils/as-record';
import { isPlacementHidden } from '~/lib/placements';
import {
  getNavTabCandidates,
  getRoutesById,
  getTabsSlot,
  type NavTabOptions,
  type PageTab,
  resolveNavTabs,
  showsInMoreMenu,
  tabPath,
} from '~/modules/common/page/tab-routes';
import { keepTabSheetOverTab } from '~/modules/common/page/tab-sheet-state';
import { getRouter } from '~/routes/-router-instance';

/** A match as a `beforeLoad` guard reads it. */
export interface TabGuardMatch {
  routeId: string;
  fullPath: string;
  /** Interpolated: two matches of one layout route with the same pathname show the same channel. */
  pathname: string;
  params: unknown;
}

const dataTabParam = (params: unknown) => (isRecord(params) && typeof params.ltiTab === 'string' ? params.ltiTab : undefined);

const findRouteTab = (parentRouteId: string, leafPath: string | undefined) => getNavTabCandidates(parentRouteId).find((tab) => tab.path === leafPath);

const tabIdAt = (parentRouteId: string, leaf: TabGuardMatch): string | undefined =>
  dataTabParam(leaf.params) ?? findRouteTab(parentRouteId, leaf.fullPath)?.id;

/** Skips More menu tabs, which have no page, and data tabs, which no redirect may choose: an LTI tool's tab sends the person's identity on launch. */
const resolveLandingTab = (parentRouteId: string, options: NavTabOptions = {}): PageTab | undefined =>
  resolveNavTabs(parentRouteId, { ...options, dataTabs: [] }).find((tab) => !showsInMoreMenu(parentRouteId, tab.id, options.slotConfig));

/** `beforeLoad` guard: sends the bare parent and a hidden or rejected tab to the landing tab and opens a More menu tab over a page tab; reads no role pairs. */
export function guardNavTabs(
  matches: readonly TabGuardMatch[],
  parentRouteId: string,
  options: Pick<NavTabOptions, 'slotConfig' | 'allowedActions'> = {},
): void {
  const deepest = matches[matches.length - 1];
  if (!deepest) return;

  const slot = getTabsSlot(parentRouteId);
  if (!slot) return;

  const fromBareParent = deepest.routeId === parentRouteId;
  // Without the LTI platform no path is a data tab's
  let needsLanding = fromBareParent || (!appConfig.has.ltiPlatform && dataTabParam(deepest.params) !== undefined);
  if (!needsLanding) {
    const target = findRouteTab(parentRouteId, deepest.fullPath);
    // Allowed actions are undefined when the memberships cannot be read: the server then decides on `requires`.
    const notAllowed = !!target?.requires && !!options.allowedActions && !options.allowedActions.includes(target.requires);
    needsLanding = target !== undefined && (isPlacementHidden(slot, target, options) || notAllowed);
  }
  if (!needsLanding) {
    const tabId = fromBareParent ? undefined : tabIdAt(parentRouteId, deepest);
    const sheet = tabId && showsInMoreMenu(parentRouteId, tabId, options.slotConfig) && tabSheetRedirect(matches, parentRouteId, tabId, options);
    if (sheet) throw sheet;
    return;
  }

  const kept = { ...keepTabSheetOverTab(getRouter().state.location), hash: true, replace: true } as const;
  const landing = resolveLandingTab(parentRouteId, options);
  if (landing) throw redirect({ to: landing.path, params: landing.params, search: fromBareParent ? true : {}, ...kept });

  // No tab left: the guard lets the bare layout through, or it would loop.
  const layoutRoute: AnyRoute | undefined = getRoutesById()[parentRouteId];
  const layoutPath = layoutRoute && tabPath(layoutRoute);
  if (!fromBareParent && layoutPath) throw redirect({ to: layoutPath, params: true, search: {}, ...kept });
}

/**
 * Opens a More menu tab's own URL as the tab on screen, or else the landing tab, with the sheet over it and the URL masked as the tab's.
 * @returns Undefined without a page tab to open it over: the tab's route then shows as a page.
 */
function tabSheetRedirect(matches: readonly TabGuardMatch[], parentRouteId: string, tabId: string, options: Pick<NavTabOptions, 'slotConfig'>) {
  const sheetRoute: AnyRoute = getRoutesById()[matches[matches.length - 1].routeId];
  // The mask keeps the hash, which a settings link gives for the section the sheet scrolls to
  const mask = { to: tabPath(sheetRoute), params: true, search: {}, hash: true } as const;
  const background = shownTabLocation(matches, parentRouteId, options.slotConfig);
  const state = { tabSheet: { id: tabId, backgroundBelow: !!background } };

  if (background) return redirect({ href: background.publicHref, state, mask, replace: true, resetScroll: false });

  const landing = resolveLandingTab(parentRouteId, options);
  return landing && redirect({ to: landing.path, params: landing.params, search: {}, state, mask, replace: true });
}

/** The location on screen when its tab belongs to the same channel and is no More menu tab: the sheet opens over it. */
function shownTabLocation(matches: readonly TabGuardMatch[], parentRouteId: string, slotConfig?: SlotToolsConfig) {
  const { matches: shown, resolvedLocation } = getRouter().state;
  const shownLeaf = shown.at(-1);
  const pathname = matches.find((match) => match.routeId === parentRouteId)?.pathname;
  if (!resolvedLocation || !shownLeaf || shownLeaf.routeId === parentRouteId) return undefined;
  if (!shown.some((match) => match.routeId === parentRouteId && match.pathname === pathname)) return undefined;
  const shownTabId = tabIdAt(parentRouteId, shownLeaf);
  return shownTabId && !showsInMoreMenu(parentRouteId, shownTabId, slotConfig) ? resolvedLocation : undefined;
}

export function useNavTabRedirect(parentRouteId: string, leafPath: string | undefined, options: NavTabOptions = {}): void {
  const navigate = useNavigate();
  const target = navTabRedirectTarget(parentRouteId, leafPath, options);

  const targetId = target?.id;
  const redirect = useEffectEvent(() => {
    if (target) void navigate({ to: target.path, params: target.params, replace: true, ...keepTabSheetOverTab(getRouter().state.location) });
  });
  useEffect(() => {
    if (targetId) redirect();
  }, [targetId]);
}

/** The landing tab while an arrangement hides the current one; allowed actions read empty while memberships load and never count. */
export function navTabRedirectTarget(parentRouteId: string, leafPath: string | undefined, options: NavTabOptions = {}): PageTab | undefined {
  const active = findRouteTab(parentRouteId, leafPath);
  const slot = getTabsSlot(parentRouteId);
  const hidden = slot !== undefined && active !== undefined && isPlacementHidden(slot, active, options);
  return hidden ? resolveLandingTab(parentRouteId, options) : undefined;
}

/** Primitives only: the leaf match object is new on every navigation. */
export function useTabLocation(): { dataTabId: string | undefined; leafPath: string | undefined } {
  const leafPath = useRouterState({ select: (state) => state.matches.at(-1)?.fullPath });
  const dataTabId = useRouterState({ select: (state) => dataTabParam(state.matches.at(-1)?.params) });
  return { dataTabId, leafPath };
}
