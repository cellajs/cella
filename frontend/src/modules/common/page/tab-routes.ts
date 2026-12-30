// review:unreviewed

import type { AnyRoute, LinkComponentProps } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { appConfig, type ChannelEntityType, hierarchy } from 'shared';
import type { SlotToolsConfig } from 'shared/tools-config';
import {
  type DataTab,
  dataTabOrder,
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

export const tabPath = (route: AnyRoute) => route.fullPath as PageTab['path'];

const dataTabParams = (ltiTab: string) => ((prev: Record<string, string>) => ({ ...prev, ltiTab })) as PageTab['params'];

export interface NavTabOptions extends PlacementListOptions {
  dataTabs?: readonly DataTab[];
}

// Cast: generated FileRoutesById is a closed interface without index signature
export const getRoutesById = () => getRouter().routesById as unknown as Record<string, AnyRoute>;

export const getTabsSlot = (parentRouteId: string): Slot | undefined => getRoutesById()[parentRouteId]?.options.staticData?.tabsSlot;

const findDataTabRoute = (parentRouteId: string) => getChildRoutes(parentRouteId).find((route) => route.path === '$ltiTab');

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

/** The layout's child routes: its tabs, and the `$ltiTab` route that opens data tabs. */
function getChildRoutes(parentRouteId: string): AnyRoute[] {
  const children: unknown = getRoutesById()[parentRouteId]?.children;
  return Array.isArray(children) ? children : [];
}

export function getTabsRouteId(slot: Slot): string | undefined {
  const routesById = getRoutesById();
  return Object.keys(routesById).find((routeId) => routesById[routeId].options.staticData?.tabsSlot === slot);
}

/** The layout route whose children are the channel type's page tabs. */
export function requireChannelTabsRouteId(channelType: ChannelEntityType): string {
  const routeId = getTabsRouteId(`${channelType}.tabs`);
  if (!routeId) throw new Error(`Channel type '${channelType}' has no layout route with the tabs slot '${channelType}.tabs'`);
  return routeId;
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

interface NavCandidate extends PlacementDescriptor {
  order: number;
  path: PageTab['path'];
  params: PageTab['params'];
}

/** Every tab the layout's child routes declare, ungated and unordered; `resolveNavTabs` gates and orders them. */
export function getNavTabCandidates(parentRouteId: string): NavCandidate[] {
  return getChildRoutes(parentRouteId).flatMap((route) => {
    const navTab = route.options.staticData?.navTab;
    return navTab ? [{ ...navTab, order: navTab.order ?? 0, path: tabPath(route), params: true }] : [];
  });
}

export const hostsDataTabs = (parentRouteId: string): boolean => !!findDataTabRoute(parentRouteId);

/** Splits resolved tabs between the tab bar and the More menu. */
export function splitMoreTabs(parentRouteId: string, tabs: PageTab[], slotConfig?: SlotToolsConfig): { bar: PageTab[]; more: PageTab[] } {
  const inMore = (tab: PageTab) => showsInMoreMenu(parentRouteId, tab.id, slotConfig);
  return { bar: tabs.filter((tab) => !inMore(tab)), more: tabs.filter(inMore) };
}

/** Listed in `more` by the narrowest arrangement layer and able to render outside its route. */
export function showsInMoreMenu(parentRouteId: string, tabId: string, slotConfig?: SlotToolsConfig): boolean {
  const slot = getTabsSlot(parentRouteId);
  return !!slot && moreTabIds(slot, slotConfig).includes(tabId) && rendersOutsideRoute(parentRouteId, tabId);
}

/** The child route whose `navTab` declares `tabId`; a data tab has none. */
const findTabRoute = (parentRouteId: string, tabId: string) =>
  getChildRoutes(parentRouteId).find((route) => route.options.staticData?.navTab?.id === tabId);

/** A sheet renders a route tab's component outside its match: the route may load or guard nothing, and validate search only with `localSearchInSheet`. */
export function rendersOutsideRoute(parentRouteId: string, tabId: string): boolean {
  const options = findTabRoute(parentRouteId, tabId)?.options;
  if (!options) return true;
  return (!options.validateSearch || !!options.staticData?.localSearchInSheet) && !options.loader && !options.beforeLoad;
}

/** A route tab's component; undefined for a data tab. */
export const tabRouteComponent = (parentRouteId: string, tabId: string) => findTabRoute(parentRouteId, tabId)?.options.component;

export function showsTabsInMenu(parentRouteId: string): boolean {
  const slot = getTabsSlot(parentRouteId);
  if (!slot) return false;
  const [entityType, surface] = slot.split('.');
  return surface === 'tabs' && hierarchy.isChannel(entityType) && showsChannelTabsInMenu(entityType);
}

export function showsChannelTabsInMenu(entityType: ChannelEntityType): boolean {
  return appConfig.navigation.pageTabs[entityType] === 'menu';
}
