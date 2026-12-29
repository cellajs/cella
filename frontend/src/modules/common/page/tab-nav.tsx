// review:unreviewed

import { Link } from '@tanstack/react-router';
import { type ReactNode, useEffect, useEffectEvent, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { settledAfterMountMs, useDelayedFlag } from '~/hooks/use-delayed-flag';
import type { PageHeaderContent } from '~/modules/common/page/header';
import { useNavTabRedirect, useTabLocation } from '~/modules/common/page/tab-guard';
import { useTabIndicator } from '~/modules/common/page/tab-indicator';
import { TabNavItem, TabNavShell } from '~/modules/common/page/tab-nav-shell';
import { hostsDataTabs, type NavTabOptions, type PageTab, resolveNavTabs, showsTabsInMenu, splitMoreTabs } from '~/modules/common/page/tab-routes';
import { useScrollResetOnNavigate } from '~/modules/common/scroll-reset';
import { getHasNavigated } from '~/routes/-nav-transition';

interface PageTabNavProps extends NavTabOptions {
  /** The route whose children (`staticData.navTab`) are the tabs. */
  parentRouteId: string;
  header?: PageHeaderContent;
  /** At the end of the bar, only where the route shows data tabs. */
  end?: ReactNode;
  className?: string;
}

export function PageTabNav({ parentRouteId, header, end, className, ...placementOptions }: PageTabNavProps) {
  const { dataTabId, leafPath } = useTabLocation();
  useNavTabRedirect(parentRouteId, leafPath, placementOptions);

  if (showsTabsInMenu(parentRouteId)) return null;

  const tabs = splitMoreTabs(parentRouteId, resolveNavTabs(parentRouteId, placementOptions), placementOptions.slotConfig).bar;

  return (
    <LinkTabNav
      tabs={tabs}
      activeId={dataTabId ?? tabs.find((tab) => tab.path === leafPath)?.id}
      header={header}
      end={hostsDataTabs(parentRouteId) ? end : undefined}
      className={className}
    />
  );
}

interface LinkTabNavProps {
  tabs: PageTab[];
  /** The links' own match misses a tab whose search holds a list: the URL reads the list back as text. */
  activeId: string | undefined;
  header?: PageHeaderContent;
  /** While set, each change of its value centers the active tab in the row. */
  centerKey?: string;
  end?: ReactNode;
  className?: string;
}

export function LinkTabNav({ tabs, activeId, header, centerKey, end, className }: LinkTabNavProps) {
  const { t } = useTranslation();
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

  const hasCenteredRef = useRef(false);
  useEffect(() => {
    if (centerKey === undefined) return;
    indicator.center(hasCenteredRef.current);
    hasCenteredRef.current = true;
  }, [centerKey, indicator]);

  const scrollToResetOnNavigate = useScrollResetOnNavigate();

  return (
    <TabNavShell header={header} className={className} indicator={indicator} end={end}>
      <nav aria-label={header?.entity.name ?? t('c:tabs')} className="flex gap-1">
        {tabs.map(({ id, path, search = {}, params = true, activeOptions = { exact: true, includeSearch: false }, ...caption }, index) => {
          const isActive = id === activeId;

          // `activeOptions` stays: the router sets `aria-current` on its own match whatever the props say
          return (
            <TabNavItem
              key={id}
              {...caption}
              isActive={isActive}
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
      </nav>
    </TabNavShell>
  );
}
