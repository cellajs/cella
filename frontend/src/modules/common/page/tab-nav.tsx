// review:unreviewed

import { Link } from '@tanstack/react-router';
import { type ReactNode, useEffect, useEffectEvent, useRef } from 'react';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { settledAfterMountMs, useDelayedFlag } from '~/hooks/use-delayed-flag';
import { getHasNavigated } from '~/lib/nav-transition';
import type { PageHeaderContent } from '~/modules/common/page/header';
import { useTabIndicator } from '~/modules/common/page/tab-indicator';
import { TabNavItem, TabNavShell } from '~/modules/common/page/tab-nav-shell';
import {
  findActiveTab,
  hostsDataTabs,
  type NavTabOptions,
  type PageTab,
  resolveNavTabs,
  showsTabsInMenu,
  useNavTabRedirect,
  useTabLocation,
} from '~/modules/common/page/tab-routes';
import { useScrollResetOnNavigate } from '~/modules/common/scroll-reset';

interface PageTabNavProps extends NavTabOptions {
  /** Derives the tabs from this route's children (`staticData.navTab`) and its tabs slot. */
  parentRouteId: string;
  header?: PageHeaderContent;
  /** At the end of the bar, only where the route hosts data tabs. */
  end?: ReactNode;
  className?: string;
}

/** The tab bar of a page whose tabs are its route's children. */
export function PageTabNav({ parentRouteId, header, end, className, ...placementOptions }: PageTabNavProps) {
  const location = useTabLocation();
  useNavTabRedirect(parentRouteId, location, placementOptions);

  // The menu lists these tabs; the redirect above still keeps the page off a disabled tab
  if (showsTabsInMenu(parentRouteId)) return null;

  const tabs = resolveNavTabs(parentRouteId, placementOptions);

  return (
    <LinkTabNav
      tabs={tabs}
      activeId={findActiveTab(tabs, location)?.id}
      header={header}
      end={hostsDataTabs(parentRouteId) ? end : undefined}
      className={className}
    />
  );
}

interface LinkTabNavProps {
  tabs: PageTab[];
  /** The tab drawn as active, which the links' own match cannot tell on a search holding a list: the URL reads the list back as text. */
  activeId: string | undefined;
  header?: PageHeaderContent;
  /** While set, each change of its value centers the active tab in the row. */
  centerKey?: string;
  end?: ReactNode;
  className?: string;
}

/** A tab bar of links the caller lists. */
export function LinkTabNav({ tabs, activeId, header, centerKey, end, className }: LinkTabNavProps) {
  const isMobile = useBreakpointBelow('sm', false);
  const hasStarted = useDelayedFlag(true, settledAfterMountMs);

  const indicator = useTabIndicator();
  const firstTabRef = useRef<HTMLAnchorElement>(null);

  const focusFirstTab = useEffectEvent(() => {
    if (!isMobile && getHasNavigated()) firstTabRef.current?.focus();
  });
  useEffect(() => {
    if (hasStarted) focusFirstTab();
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
    <TabNavShell header={header} className={className} indicator={indicator} end={end}>
      {tabs.map(({ id, path, icon, search = {}, params = true, activeOptions = { exact: true, includeSearch: false }, ...caption }, index) => {
        const isActive = id === activeId;

        // `activeOptions` stays: the router sets `aria-current` on its own match whatever the props say
        return (
          <TabNavItem
            key={id}
            {...caption}
            icon={icon}
            active={isActive}
            indicator={indicator}
            render={
              <Link
                id={`tab-${id}`}
                ref={index === 0 ? firstTabRef : undefined}
                resetScroll={false}
                to={path}
                draggable={false}
                aria-current={isActive ? 'page' : undefined}
                params={params}
                search={search}
                activeOptions={activeOptions}
                onClick={scrollToResetOnNavigate}
              />
            }
          />
        );
      })}
    </TabNavShell>
  );
}
