// review:unreviewed

import { type AnyRoute, type HistoryState, type LinkComponentProps, redirect, useMatch, useNavigate, useRouterState } from '@tanstack/react-router';
import { type ReactNode, useEffect, useEffectEvent } from 'react';
import { appConfig, type ChannelEntityType, hierarchy } from 'shared';
import type { SlotToolsConfig } from 'shared/tools-config';
import { isRecord } from 'shared/utils/as-record';
import {
  type DataTab,
  dataTabOrder,
  isPlacementHidden,
  moreTabIds,
  type PlacementDescriptor,
  type PlacementListOptions,
  resolvePlacementList,
  type Slot,
} from '~/lib/placements';
import type { TabLabel } from '~/modules/common/page/tab-nav-shell';
import { getRouter } from '~/routes/-router-instance';

export type PageTab = TabLabel & {
  id: string;
  icon?: ReactNode;
  path: LinkComponentProps['to'];
  params?: LinkComponentProps['params'];
  search?: LinkComponentProps['search'];
  activeOptions?: LinkComponentProps['activeOptions'];
};

const tabPath = (route: AnyRoute) => route.fullPath as PageTab['path'];

const dataTabParams = (ltiTab: string) => ((prev: Record<string, string>) => ({ ...prev, ltiTab })) as PageTab['params'];

export interface NavTabOptions extends PlacementListOptions {
  dataTabs?: readonly DataTab[];
}

// Cast: generated FileRoutesById is a closed interface without index signature
const getRoutesById = () => getRouter().routesById as unknown as Record<string, AnyRoute>;

const getTabsSlot = (parentRouteId: string): Slot | undefined => getRoutesById()[parentRouteId]?.options?.staticData?.tabsSlot;

export function getTabsRouteId(slot: Slot): string | undefined {
  const routesById = getRoutesById();
  return Object.keys(routesById).find((routeId) => routesById[routeId].options?.staticData?.tabsSlot === slot);
}

export function showsChannelTabsInMenu(entityType: ChannelEntityType): boolean {
  return appConfig.navigation.pageTabs[entityType] === 'menu';
}

export function showsTabsInMenu(parentRouteId: string): boolean {
  const slot = getTabsSlot(parentRouteId);
  if (!slot) return false;
  const [entityType, surface] = slot.split('.');
  return surface === 'tabs' && hierarchy.isChannel(entityType) && showsChannelTabsInMenu(entityType);
}

interface NavCandidate extends PlacementDescriptor {
  order: number;
  path: PageTab['path'];
  params: PageTab['params'];
}

const dataTabParam = (params: unknown) => (isRecord(params) && typeof params.ltiTab === 'string' ? params.ltiTab : undefined);

const findDataTabRoute = (parentRouteId: string) => getChildRoutes(parentRouteId).find((route) => route.path === '$ltiTab');

export const hostsDataTabs = (parentRouteId: string): boolean => !!findDataTabRoute(parentRouteId);

/** The layout's child routes: its tabs, and the `$ltiTab` route that opens data tabs. */
function getChildRoutes(parentRouteId: string): AnyRoute[] {
  const children: unknown = getRoutesById()[parentRouteId]?.children;
  return Array.isArray(children) ? children : [];
}

/** The child route whose `navTab` declares `tabId`; a data tab has none. */
const findTabRoute = (parentRouteId: string, tabId: string) =>
  getChildRoutes(parentRouteId).find((route) => route.options?.staticData?.navTab?.id === tabId);

/** A sheet renders a route tab's component outside its match: the route may load or guard nothing, and validate search only with `localSearchInSheet`. */
export function rendersOutsideRoute(parentRouteId: string, tabId: string): boolean {
  const options = findTabRoute(parentRouteId, tabId)?.options;
  if (!options) return true;
  return (!options.validateSearch || !!options.staticData?.localSearchInSheet) && !options.loader && !options.beforeLoad;
}

/** Listed in `more` by the narrowest arrangement layer and able to render outside its route. */
export function showsInMoreMenu(parentRouteId: string, tabId: string, slotConfig?: SlotToolsConfig): boolean {
  const slot = getTabsSlot(parentRouteId);
  return !!slot && moreTabIds(slot, slotConfig).includes(tabId) && rendersOutsideRoute(parentRouteId, tabId);
}

/** Splits resolved tabs between the tab bar and the More menu. */
export function splitMoreTabs(parentRouteId: string, tabs: PageTab[], slotConfig?: SlotToolsConfig): { bar: PageTab[]; more: PageTab[] } {
  const inMore = (tab: PageTab) => showsInMoreMenu(parentRouteId, tab.id, slotConfig);
  return { bar: tabs.filter((tab) => !inMore(tab)), more: tabs.filter(inMore) };
}

/** A route tab's component; undefined for a data tab. */
export const tabRouteComponent = (parentRouteId: string, tabId: string) => findTabRoute(parentRouteId, tabId)?.options.component;

/** History state of an open tab sheet; `backgroundBelow`: the entry below shows the same tab without it, so closing steps back. */
export interface TabSheetState {
  id: string;
  backgroundBelow: boolean;
}

/** History state outlives a release, so it is narrowed on read. */
export function readTabSheet(state: unknown): TabSheetState | undefined {
  if (!isRecord(state) || !isRecord(state.tabSheet)) return undefined;
  const { id, backgroundBelow } = state.tabSheet;
  return typeof id === 'string' && typeof backgroundBelow === 'boolean' ? { id, backgroundBelow } : undefined;
}

export const useTabSheetId = () => useRouterState({ select: (state) => readTabSheet(state.location.state)?.id });

/** Whether a tab's own route renders the component; false in a tab sheet, whose list keeps its search out of the URL. */
export const useOwnsPage = () => useMatch({ strict: false, select: (match) => !!match.staticData.navTab });

/** History state for a navigation that changes only the search: an open tab sheet stays, and closing it no longer steps back. */
export function keepTabSheet(state: HistoryState): HistoryState {
  const tabSheet = readTabSheet(state);
  return tabSheet ? { tabSheet: { ...tabSheet, backgroundBelow: false } } : {};
}

/** Every tab the layout's child routes declare, ungated and unordered; `resolveNavTabs` gates and orders them. */
export function getNavTabCandidates(parentRouteId: string): NavCandidate[] {
  return getChildRoutes(parentRouteId).flatMap((route) => {
    const navTab = route.options?.staticData?.navTab;
    return navTab ? [{ ...navTab, order: navTab.order ?? 0, path: tabPath(route), params: true }] : [];
  });
}

const findRouteTab = (parentRouteId: string, leafPath: string | undefined) => getNavTabCandidates(parentRouteId).find((tab) => tab.path === leafPath);

/** Gates the tabs on `allowedActions` and `pairs` and sorts them on `order`, the channel's stored order first. */
export function resolveNavTabs(parentRouteId: string, { dataTabs = [], ...options }: NavTabOptions = {}): PageTab[] {
  const slot = getTabsSlot(parentRouteId);
  if (!slot) return [];

  const candidates = [...getNavTabCandidates(parentRouteId), ...getDataTabCandidates(parentRouteId, dataTabs)];
  return resolvePlacementList(slot, candidates, options).map(({ id, path, params, ...tab }) =>
    'text' in tab ? { id, text: tab.text, path, params } : { id, label: tab.label, resource: tab.resource, path, params },
  );
}

function getDataTabCandidates(parentRouteId: string, dataTabs: readonly DataTab[]) {
  const dataTabRoute = findDataTabRoute(parentRouteId);
  if (!dataTabRoute) return [];
  return dataTabs.map(({ id, title }) => ({
    id,
    text: title,
    order: dataTabOrder,
    locked: true,
    path: tabPath(dataTabRoute),
    params: dataTabParams(id),
  }));
}

/** Skips More menu tabs, which have no page, and data tabs, which no redirect may choose: an LTI tool's tab sends the person's identity on launch. */
const resolveLandingTab = (parentRouteId: string, options: NavTabOptions = {}): PageTab | undefined =>
  resolveNavTabs(parentRouteId, { ...options, dataTabs: [] }).find((tab) => !showsInMoreMenu(parentRouteId, tab.id, options.slotConfig));

/** A channel's page tabs as its page bar shows them, linked with `channelParams` to work from any page. */
export function resolveChannelTabs(entityType: ChannelEntityType, channelParams: Record<string, string>, options: NavTabOptions = {}): PageTab[] {
  const routeId = getTabsRouteId(`${entityType}.tabs`);
  if (!routeId) return [];

  const dataTabRoute = findDataTabRoute(routeId);
  const dataTabPath = dataTabRoute && tabPath(dataTabRoute);
  return resolveNavTabs(routeId, options).map((tab) => ({
    ...tab,
    params: tab.path === dataTabPath ? { ...channelParams, ltiTab: tab.id } : channelParams,
  }));
}

/** A match as a `beforeLoad` guard reads it. */
export interface TabGuardMatch {
  routeId: string;
  fullPath: string;
  /** Interpolated: two matches of one layout route with the same pathname show the same channel. */
  pathname: string;
  params: unknown;
}

const tabIdAt = (parentRouteId: string, leaf: TabGuardMatch): string | undefined =>
  dataTabParam(leaf.params) ?? findRouteTab(parentRouteId, leaf.fullPath)?.id;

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

  const landing = resolveLandingTab(parentRouteId, options);
  if (landing) throw redirect({ to: landing.path, params: landing.params, search: fromBareParent ? true : {}, replace: true, hash: true });

  // No tab left: the guard lets the bare layout through, or it would loop.
  const layoutRoute: AnyRoute | undefined = getRoutesById()[parentRouteId];
  const layoutPath = layoutRoute && tabPath(layoutRoute);
  if (!fromBareParent && layoutPath) throw redirect({ to: layoutPath, params: true, search: {}, replace: true, hash: true });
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

export function useNavTabRedirect(parentRouteId: string, leafPath: string | undefined, options: NavTabOptions = {}): void {
  const navigate = useNavigate();
  const target = navTabRedirectTarget(parentRouteId, leafPath, options);

  const targetId = target?.id;
  const redirect = useEffectEvent(() => {
    if (target) void navigate({ to: target.path, params: target.params, replace: true });
  });
  useEffect(() => {
    if (targetId) redirect();
  }, [targetId]);
}
