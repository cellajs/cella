// review:unreviewed

import { type AnyRoute, Link, type LinkComponentProps, redirect, useNavigate, useRouterState } from '@tanstack/react-router';
import { type ReactNode, useEffect, useRef } from 'react';
import { appConfig, type ChannelEntityType, isChannel } from 'shared';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { settledAfterMountMs, useDelayedFlag } from '~/hooks/use-delayed-flag';
import {
  type DataTab,
  dataTabOrder,
  getSlotDescriptors,
  isPlacementHidden,
  type PlacementDescriptor,
  type ResolveRowHomeOptions,
  resolvePlacementList,
  type Slot,
} from '~/lib/placements';
import type { AvatarEntity } from '~/modules/common/entity-avatar';
import { ActiveTabMarker, useTabIndicator } from '~/modules/common/page/tab-indicator';
import { type TabLabel, TabNavLabel, TabNavShell, tabNavItemClass } from '~/modules/common/page/tab-nav-shell';
import { useScrollResetOnNavigate } from '~/modules/common/scroll-reset';
import { getRouter } from '~/routes/-router-instance';
import { getHasNavigated } from '~/utils/nav-transition';

export type PageTab = TabLabel & {
  id: string;
  icon?: ReactNode;
  path: LinkComponentProps['to'];
  params?: LinkComponentProps['params'];
  search?: LinkComponentProps['search'];
  activeOptions?: LinkComponentProps['activeOptions'];
};

export interface NavTabOptions extends ResolveRowHomeOptions {
  dataTabs?: readonly DataTab[];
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

function showsTabsInMenu(slot: Slot): boolean {
  const [entityType, surface] = slot.split('.');
  return surface === 'tabs' && isChannel(entityType) && channelTabsInMenu(entityType);
}

interface NavCandidate extends PlacementDescriptor {
  order: number;
  path: PageTab['path'];
  params: PageTab['params'];
}

const toolParam = (params: unknown) => (params as { tool?: string } | undefined)?.tool;

const findActiveTab = (candidates: NavCandidate[], toolId: string | undefined, fullPath: string | undefined) =>
  toolId ? candidates.find((tab) => tab.id === toolId) : candidates.find((tab) => tab.path === fullPath);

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
      // Cast: PageTab link props are the loose LinkComponentProps; `true` inherits current params
      return { ...navTab, order: navTab.order ?? 0, path: route.fullPath as PageTab['path'], params: true as PageTab['params'] };
    })
    .filter((tab): tab is NavCandidate => tab !== null);

  const hostChild = getToolHost(parentRouteId);
  const registryCandidates: NavCandidate[] =
    slot && hostChild
      ? getSlotDescriptors(slot).map((tool) => ({
          ...tool,
          order: tool.order ?? 0,
          path: hostChild.fullPath as PageTab['path'],
          // Cast: preserve the surface's own params (tenant/org), set only the host's `$tool` id
          params: ((prev: Record<string, string>) => ({ ...prev, tool: tool.id })) as PageTab['params'],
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
    path: hostChild.fullPath as PageTab['path'],
    // Cast: preserve the surface's own params (tenant/org), set only the host's `$tool` id
    params: ((prev: Record<string, string>) => ({ ...prev, tool: id })) as PageTab['params'],
  }));
}

/** Gates the tabs on `grants` and `pairs` and sorts them on `order`, the channel's stored order first. */
function resolveNavTabs(parentRouteId: string, { dataTabs = [], ...options }: NavTabOptions = {}): PageTab[] {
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

  return resolveNavTabs(routeId, options).map((tab) => ({
    ...tab,
    params: typeof tab.params === 'function' ? { ...channelParams, tool: tab.id } : channelParams,
  }));
}

/** @public */
export const defaultNavTabPath = (parentRouteId: string, options?: NavTabOptions): string | undefined =>
  resolveLandingTab(parentRouteId, options)?.path;

/**
 * `beforeLoad` guard: redirects the bare parent and a hidden or ungranted tab to the landing tab.
 * @throws A replacing redirect.
 */
export function guardNavTabs(
  matches: readonly { routeId: string; fullPath: string; params: unknown }[],
  parentRouteId: string,
  options: Pick<NavTabOptions, 'slotConfig' | 'grants'> = {},
): void {
  const deepest = matches[matches.length - 1];
  if (!deepest) return;

  const slot = getTabsSlot(parentRouteId);
  if (!slot) return;

  const fromBareParent = deepest.routeId === parentRouteId;
  let needsLanding = fromBareParent;
  if (!needsLanding) {
    const target = findActiveTab(getNavTabCandidates(parentRouteId), toolParam(deepest.params), deepest.fullPath);
    // Grants are undefined when the memberships cannot be read: the server then decides on `requires`.
    const ungranted = !!target?.requires && !!options.grants && !options.grants.includes(target.requires);
    needsLanding = target !== undefined && (isPlacementHidden(slot, target, options) || ungranted);
  }
  if (!needsLanding) return;

  const landing = resolveLandingTab(parentRouteId, options);
  if (landing) throw redirect({ to: landing.path, params: landing.params, search: fromBareParent ? true : {}, replace: true, hash: true });

  // No tab left: a refused tab goes to the layout, and the guard lets the bare layout through to avoid a loop.
  // Cast: a route's fullPath is a plain string; link paths are the loose LinkComponentProps, as for the tabs above.
  const layoutPath = getRoutesById()[parentRouteId]?.fullPath as PageTab['path'] | undefined;
  if (!fromBareParent && layoutPath) throw redirect({ to: layoutPath, params: true, search: {}, replace: true, hash: true });
}

export function navTabRedirectTarget(
  parentRouteId: string,
  location: { toolId: string | undefined; leafPath: string | undefined },
  options: NavTabOptions = {},
): PageTab | undefined {
  const active = findActiveTab(getNavTabCandidates(parentRouteId), location.toolId, location.leafPath);
  const slot = getTabsSlot(parentRouteId);
  const hidden = slot !== undefined && active !== undefined && isPlacementHidden(slot, active, options);
  return hidden ? resolveLandingTab(parentRouteId, options) : undefined;
}

/** @public Replace-navigates to the landing tab while `arrangements` or the channel arrangement hides the current tab. */
export function useNavTabRedirect(parentRouteId: string, options: NavTabOptions = {}): void {
  const navigate = useNavigate();
  // Primitives only: the leaf match object is new on every navigation
  const leafPath = useRouterState({ select: (state) => state.matches.at(-1)?.fullPath });
  const toolId = useRouterState({ select: (state) => toolParam(state.matches.at(-1)?.params) });
  const target = navTabRedirectTarget(parentRouteId, { toolId, leafPath }, options);

  const targetId = target?.id;
  useEffect(() => {
    if (target) void navigate({ to: target.path, params: target.params, replace: true });
  }, [navigate, targetId]);
}

interface PageTabNavProps extends NavTabOptions {
  /** Derives the tabs from this route's children (`staticData.navTab`) and its tabs slot. */
  parentRouteId: string;
  title?: string;
  avatar?: AvatarEntity;
  /** At the end of the bar, only where the route hosts data tabs. */
  end?: ReactNode;
  className?: string;
}

/** The tab bar of a page whose tabs are its route's children. */
export function PageTabNav({ parentRouteId, title, avatar, end, className, ...placementOptions }: PageTabNavProps) {
  useNavTabRedirect(parentRouteId, placementOptions);

  // The menu lists these tabs; the redirect above still keeps the page off a disabled tab
  const slot = getTabsSlot(parentRouteId);
  if (slot && showsTabsInMenu(slot)) return null;

  return (
    <LinkTabNav
      tabs={resolveNavTabs(parentRouteId, placementOptions)}
      title={title}
      avatar={avatar}
      end={hostsDataTabs(parentRouteId) ? end : undefined}
      className={className}
    />
  );
}

interface LinkTabNavProps {
  tabs: PageTab[];
  title?: string;
  avatar?: AvatarEntity;
  /** Marks the first tab active as well, for a location that matches none of the tabs. */
  fallbackToFirst?: boolean;
  /** Overrides the links' own match, which fails on a search holding a list: the URL reads the list back as text. */
  activeId?: string;
  /** While set, each change of its value centers the active tab in the row. */
  centerKey?: string;
  end?: ReactNode;
  className?: string;
}

/** A tab bar of links the caller lists. */
export function LinkTabNav({ tabs, title, avatar, fallbackToFirst, activeId, centerKey, end, className }: LinkTabNavProps) {
  const isMobile = useBreakpointBelow('sm', false);
  const hasStarted = useDelayedFlag(true, settledAfterMountMs);

  const indicator = useTabIndicator();
  const firstTabRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    if (!isMobile && hasStarted && getHasNavigated()) firstTabRef.current?.focus();
  }, [hasStarted]);

  // Child effects run first: the active tab has revealed itself. On mount the row jumps, like a reveal.
  const hasCenteredRef = useRef(false);
  useEffect(() => {
    if (centerKey === undefined) return;
    indicator.center(hasCenteredRef.current);
    hasCenteredRef.current = true;
  }, [centerKey, indicator]);

  const scrollToResetOnNavigate = useScrollResetOnNavigate();

  return (
    <TabNavShell title={title} avatar={avatar} className={className} indicator={indicator} end={end}>
      {tabs.map(({ id, path, icon, search = {}, params = true, activeOptions = { exact: true, includeSearch: false }, ...caption }, index) => {
        const isMarked = activeId === undefined ? fallbackToFirst && index === 0 : activeId === id;

        return (
          <Link
            key={id}
            id={`tab-${id}`}
            ref={index === 0 ? firstTabRef : undefined}
            resetScroll={false}
            className={tabNavItemClass}
            to={path}
            draggable={false}
            data-active={isMarked || undefined}
            aria-current={isMarked ? 'page' : undefined}
            params={params}
            search={search}
            activeOptions={activeOptions}
            activeProps={activeId === undefined ? { 'data-active': true } : {}}
            onClick={scrollToResetOnNavigate}
          >
            {({ isActive }) => (
              <>
                <TabNavLabel {...caption} icon={icon} />
                {(activeId === undefined ? isActive || isMarked : isMarked) && <ActiveTabMarker indicator={indicator} />}
              </>
            )}
          </Link>
        );
      })}
    </TabNavShell>
  );
}
