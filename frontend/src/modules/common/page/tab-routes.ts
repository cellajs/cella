// review:unreviewed

import { type AnyRoute, type LinkComponentProps, redirect, useNavigate, useRouterState } from '@tanstack/react-router';
import { type ReactNode, useEffect, useEffectEvent } from 'react';
import { appConfig, type ChannelEntityType, isChannel } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import {
  type DataTab,
  dataTabOrder,
  getSlotDescriptors,
  isPlacementHidden,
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

// Cast: a route's fullPath is a plain string; tab links take the loose LinkComponentProps.
const tabPath = (route: AnyRoute) => route.fullPath as PageTab['path'];

// Cast: preserve the surface's own params (tenant/org), set only the host's `$tool` id.
const toolTabParams = (toolId: string) => ((prev: Record<string, string>) => ({ ...prev, tool: toolId })) as PageTab['params'];

export interface NavTabOptions extends PlacementListOptions {
  dataTabs?: readonly DataTab[];
}

/** The leaf route's path and its `$tool` param. */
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

/** Whether a channel type's page tabs show in the menu in place of the page header's tab bar. */
export function channelTabsInMenu(entityType: ChannelEntityType): boolean {
  return appConfig.navigation.pageTabs[entityType] === 'menu';
}

/** Whether the menu lists the tabs of this route's surface in place of its tab bar. */
export function showsTabsInMenu(parentRouteId: string): boolean {
  const slot = getTabsSlot(parentRouteId);
  if (!slot) return false;
  const [entityType, surface] = slot.split('.');
  return surface === 'tabs' && isChannel(entityType) && channelTabsInMenu(entityType);
}

interface NavCandidate extends PlacementDescriptor {
  order: number;
  path: PageTab['path'];
  params: PageTab['params'];
}

const toolParam = (params: unknown) => (isRecord(params) && typeof params.tool === 'string' ? params.tool : undefined);

/** The tab a location opens: the `$tool` param names a tool tab, otherwise the leaf path matches a route tab. */
export const findActiveTab = <T extends { id: string; path: PageTab['path'] }>(tabs: T[], { toolId, leafPath }: TabLocation) =>
  toolId ? tabs.find((tab) => tab.id === toolId) : tabs.find((tab) => tab.path === leafPath);

/** The layout's `$tool` child route, which opens its registry tabs and data tabs. */
const getToolHost = (parentRouteId: string): AnyRoute | undefined => {
  const parentRoute: AnyRoute | undefined = getRoutesById()[parentRouteId];
  return parentRoute && getChildRoutes(parentRoute).find((route) => route.path === '$tool');
};

export const hostsDataTabs = (parentRouteId: string): boolean => !!getToolHost(parentRouteId);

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
      // `true` inherits the current params.
      return { ...navTab, order: navTab.order ?? 0, path: tabPath(route), params: true };
    })
    .filter((tab) => tab !== null);

  const hostChild = getToolHost(parentRouteId);
  const registryCandidates: NavCandidate[] =
    slot && hostChild
      ? getSlotDescriptors(slot).map((tool) => ({
          ...tool,
          order: tool.order ?? 0,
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
    'text' in tab ? { id, text: tab.text, path, params } : { id, label: tab.label, path, params },
  );
}

/** Skips data tabs, which no redirect may open: an LTI tool's tab launches on mount and sends the person's identity. */
const resolveLandingTab = (parentRouteId: string, options: NavTabOptions = {}): PageTab | undefined =>
  resolveNavTabs(parentRouteId, { ...options, dataTabs: [] })[0];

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

/**
 * `beforeLoad` guard: redirects the bare parent and a hidden or not allowed tab to the landing tab.
 * It reads no role pairs: `visibleTo` is a UI condition.
 * @throws A replacing redirect.
 */
export function guardNavTabs(
  matches: readonly { routeId: string; fullPath: string; params: unknown }[],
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
  if (!needsLanding) return;

  const landing = resolveLandingTab(parentRouteId, options);
  if (landing) throw redirect({ to: landing.path, params: landing.params, search: fromBareParent ? true : {}, replace: true, hash: true });

  // No tab left: a refused tab goes to the layout, and the guard lets the bare layout through to avoid a loop.
  const layoutRoute: AnyRoute | undefined = getRoutesById()[parentRouteId];
  const layoutPath = layoutRoute && tabPath(layoutRoute);
  if (!fromBareParent && layoutPath) throw redirect({ to: layoutPath, params: true, search: {}, replace: true, hash: true });
}

/**
 * The landing tab while an arrangement hides the current tab.
 * It follows arrangements only: allowed actions and pairs read empty while memberships load and would bounce a person off a tab they may open.
 */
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

/** Replace-navigates to the landing tab while `arrangements` or the channel arrangement hides the current tab. */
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
