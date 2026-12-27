// review:unreviewed

import { type AnyRoute, type HistoryState, type LinkComponentProps, redirect, useMatch, useNavigate, useRouterState } from '@tanstack/react-router';
import { type ReactNode, useEffect, useEffectEvent } from 'react';
import { appConfig, type ChannelEntityType, isChannel } from 'shared';
import type { SlotToolsConfig } from 'shared/tools-config';
import { isRecord } from 'shared/utils/as-record';
import {
  type DataTab,
  dataTabOrder,
  getTools,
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

const toolTabParams = (toolId: string) => ((prev: Record<string, string>) => ({ ...prev, tool: toolId })) as PageTab['params'];

export interface NavTabOptions extends PlacementListOptions {
  dataTabs?: readonly DataTab[];
}

export interface TabLocation {
  toolId: string | undefined;
  leafPath: string | undefined;
}

// Cast: generated FileRoutesById is a closed interface without index signature
const getRoutesById = () => getRouter().routesById as unknown as Record<string, AnyRoute>;

const getChildRoutes = (route: AnyRoute): AnyRoute[] => (Array.isArray(route.children) ? route.children : []);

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
  return surface === 'tabs' && isChannel(entityType) && showsChannelTabsInMenu(entityType);
}

interface NavCandidate extends PlacementDescriptor {
  order: number;
  path: PageTab['path'];
  params: PageTab['params'];
}

const toolParam = (params: unknown) => (isRecord(params) && typeof params.tool === 'string' ? params.tool : undefined);

/** The tab a location opens: the `$tool` param identifies a tool tab, otherwise the leaf path matches a route tab. */
export const findActiveTab = <T extends { id: string; path: PageTab['path'] }>(tabs: T[], { toolId, leafPath }: TabLocation) =>
  toolId ? tabs.find((tab) => tab.id === toolId) : tabs.find((tab) => tab.path === leafPath);

/** The layout's `$tool` child route, which opens its registry tabs and data tabs. */
const getToolHost = (parentRouteId: string): AnyRoute | undefined => {
  const parentRoute: AnyRoute | undefined = getRoutesById()[parentRouteId];
  return parentRoute && getChildRoutes(parentRoute).find((route) => route.path === '$tool');
};

export const hostsDataTabs = (parentRouteId: string): boolean => !!getToolHost(parentRouteId);

/** The child route whose `navTab` declares `tabId`; a tool or data tab has none. */
const findTabRoute = (parentRouteId: string, tabId: string): AnyRoute | undefined => {
  const parentRoute: AnyRoute | undefined = getRoutesById()[parentRouteId];
  return parentRoute && getChildRoutes(parentRoute).find((route) => route.options?.staticData?.navTab?.id === tabId);
};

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

/** A route tab's component; undefined for a tool or data tab, which the slot's tab host renders. */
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

/** Every tab a surface declares, ungated and unordered; `resolveNavTabs` gates and orders them. */
export function getNavTabCandidates(parentRouteId: string): NavCandidate[] {
  const parentRoute: AnyRoute | undefined = getRoutesById()[parentRouteId];
  if (!parentRoute) return [];

  const children = getChildRoutes(parentRoute);
  const slot = parentRoute.options?.staticData?.tabsSlot;

  const routeCandidates = children
    .map((route): NavCandidate | null => {
      const navTab = route.options?.staticData?.navTab;
      if (!navTab) return null;
      return { ...navTab, order: navTab.order ?? 0, path: tabPath(route), params: true };
    })
    .filter((tab) => tab !== null);

  const hostChild = getToolHost(parentRouteId);
  const registryCandidates: NavCandidate[] =
    slot && hostChild
      ? getTools(slot).map((tool) => ({
          ...tool,
          path: tabPath(hostChild),
          params: toolTabParams(tool.id),
        }))
      : [];

  return [...routeCandidates, ...registryCandidates];
}

function getDataTabCandidates(parentRouteId: string, dataTabs: readonly DataTab[]) {
  const hostChild = getToolHost(parentRouteId);
  if (!hostChild) return [];
  return dataTabs.map(({ id, title }) => ({
    id,
    text: title,
    order: dataTabOrder,
    locked: true,
    path: tabPath(hostChild),
    params: toolTabParams(id),
  }));
}

/** Gates the tabs on `allowedActions` and `pairs` and sorts them on `order`, the channel's stored order first. */
export function resolveNavTabs(parentRouteId: string, { dataTabs = [], ...options }: NavTabOptions = {}): PageTab[] {
  const slot = getTabsSlot(parentRouteId);
  if (!slot) return [];

  const candidates = [...getNavTabCandidates(parentRouteId), ...getDataTabCandidates(parentRouteId, dataTabs)];
  return resolvePlacementList(slot, candidates, options).map(({ id, path, params, ...tab }) =>
    'text' in tab ? { id, text: tab.text, path, params } : { id, label: tab.label, resource: tab.resource, path, params },
  );
}

/** Skips More menu tabs, which have no page, and data tabs, which no redirect may choose: an LTI tool's tab sends the person's identity on launch. */
const resolveLandingTab = (parentRouteId: string, options: NavTabOptions = {}): PageTab | undefined =>
  resolveNavTabs(parentRouteId, { ...options, dataTabs: [] }).find((tab) => !showsInMoreMenu(parentRouteId, tab.id, options.slotConfig));

/** A channel's page tabs as its page bar shows them, linked with `channelParams` to work from any page. */
export function resolveChannelTabs(entityType: ChannelEntityType, channelParams: Record<string, string>, options: NavTabOptions = {}): PageTab[] {
  const routeId = getTabsRouteId(`${entityType}.tabs`);
  if (!routeId) return [];

  const toolHost = getToolHost(routeId);
  const toolPath = toolHost && tabPath(toolHost);
  return resolveNavTabs(routeId, options).map((tab) => ({
    ...tab,
    params: tab.path === toolPath ? { ...channelParams, tool: tab.id } : channelParams,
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

/** The tab a leaf match opens: a `$tool` param identifies a tool or data tab, which no route declares. */
const tabIdAt = (parentRouteId: string, leaf: TabGuardMatch): string | undefined =>
  toolParam(leaf.params) ?? findActiveTab(getNavTabCandidates(parentRouteId), { toolId: undefined, leafPath: leaf.fullPath })?.id;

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

/**
 * Opens a More menu tab's own URL as the tab on screen, or else the landing tab, with the sheet over it and the URL masked as the tab's.
 * @returns Undefined without a page tab to open it over: the tab's route then shows as a page.
 */
function tabSheetRedirect(matches: readonly TabGuardMatch[], parentRouteId: string, tabId: string, options: Pick<NavTabOptions, 'slotConfig'>) {
  const sheetRoute: AnyRoute = getRoutesById()[matches[matches.length - 1].routeId];
  const mask = { to: tabPath(sheetRoute), params: true, search: {} } as const;
  const background = shownTabLocation(matches, parentRouteId, options.slotConfig);
  const state = { tabSheet: { id: tabId, backgroundBelow: !!background } };

  if (background) return redirect({ href: background.publicHref, state, mask, replace: true, resetScroll: false });

  const landing = resolveLandingTab(parentRouteId, options);
  return landing && redirect({ to: landing.path, params: landing.params, search: {}, state, mask, replace: true });
}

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
  let needsLanding = fromBareParent;
  if (!needsLanding) {
    const target = findActiveTab(getNavTabCandidates(parentRouteId), { toolId: toolParam(deepest.params), leafPath: deepest.fullPath });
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

/** The landing tab while an arrangement hides the current one; allowed actions read empty while memberships load and never count. */
export function navTabRedirectTarget(parentRouteId: string, location: TabLocation, options: NavTabOptions = {}): PageTab | undefined {
  const active = findActiveTab(getNavTabCandidates(parentRouteId), location);
  const slot = getTabsSlot(parentRouteId);
  const hidden = slot !== undefined && active !== undefined && isPlacementHidden(slot, active, options);
  return hidden ? resolveLandingTab(parentRouteId, options) : undefined;
}

/** Primitives only: the leaf match object is new on every navigation. */
export function useTabLocation(): TabLocation {
  const leafPath = useRouterState({ select: (state) => state.matches.at(-1)?.fullPath });
  const toolId = useRouterState({ select: (state) => toolParam(state.matches.at(-1)?.params) });
  return { toolId, leafPath };
}

export function useNavTabRedirect(parentRouteId: string, location: TabLocation, options: NavTabOptions = {}): void {
  const navigate = useNavigate();
  const target = navTabRedirectTarget(parentRouteId, location, options);

  const targetId = target?.id;
  const redirect = useEffectEvent(() => {
    if (target) void navigate({ to: target.path, params: target.params, replace: true });
  });
  useEffect(() => {
    if (targetId) redirect();
  }, [targetId]);
}
