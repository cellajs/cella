// review:unreviewed

import { useNavigate, useRouter } from '@tanstack/react-router';
import { type ReactNode, Suspense, useEffect, useEffectEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { tabText } from '~/modules/common/page/tab-nav-shell';
import { getNavTabCandidates, type NavTabOptions, rendersOutsideRoute, resolveNavTabs, tabRouteComponent } from '~/modules/common/page/tab-routes';
import { readTabSheet, useTabSheetId } from '~/modules/common/page/tab-sheet-state';
import { type SheetData, sheeter } from '~/modules/common/sheeter/sheeter-store';
import { PageSpinner } from '~/modules/common/spinner';
import { moreButtonRef } from '~/modules/entities/channel-more-menu';
import type { TabsChannel } from '~/modules/entities/use-channel-tab-options';
import { tw } from '~/utils/tw';

interface TabSheetProps {
  channel: TabsChannel;
  tabId: string;
  title: ReactNode;
  open?: boolean;
  /** Loads the content before the sheet opens and keeps it after the sheet closed. */
  keepMounted?: boolean;
  children: ReactNode;
}

/** Shows a More menu tab in a sheet over the tab on screen. */
export function TabSheet({ channel, tabId, title, open = true, keepMounted, children }: TabSheetProps) {
  const close = useCloseTabSheet();
  const id = `tab-sheet-${channel.id}-${tabId}`;
  const content = <div className="container w-full">{children}</div>;
  const sheet: SheetData = {
    id,
    triggerRef: moreButtonRef,
    side: 'right',
    title,
    className: tw('sm:w-[80vw] lg:max-w-7xl'),
    keepMounted,
    // The history state decides: a navigation that drops it closes the sheet in the cleanup below
    keepOnRouteChange: true,
    onClose: (isCleanup) => {
      if (!isCleanup) close();
    },
  };

  const mount = useEffectEvent(() => sheeter.getState().mount(content, sheet));
  useEffect(() => {
    if (!keepMounted) return;
    mount();
    return () => sheeter.getState().update(id, { keepMounted: false });
  }, [id, keepMounted]);

  const show = useEffectEvent(() => sheeter.getState().create(content, sheet));
  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    // A cleanup in the same tick cancels the open, as StrictMode's simulated remount does.
    queueMicrotask(() => {
      if (!cancelled) show();
    });

    return () => {
      cancelled = true;
      sheeter.getState().remove(id, { isCleanup: true });
    };
  }, [id, open]);

  // The sheet holds its content as created: a changed channel passes into it again
  const refresh = useEffectEvent(() => sheeter.getState().update(id, { content }));
  useEffect(() => {
    refresh();
  }, [channel]);

  return null;
}

/** Returns from an open tab sheet to the tab on screen. */
export function useCloseTabSheet() {
  const router = useRouter();
  const navigate = useNavigate();

  return () => {
    // Read now: a profile opened from the sheet changed what lies below it
    if (readTabSheet(router.state.location.state)?.backgroundBelow) return router.history.back();
    // Without state or mask: the URL shows the tab on screen again
    void navigate({ href: router.state.location.publicHref, replace: true, resetScroll: false });
  };
}

interface RouteTabSheetProps {
  channel: TabsChannel;
  /** The channel's layout route, whose children are its tabs. */
  parentRouteId: string;
  /** The tab bar's options: a tab shows only while the bar would show it. */
  options: NavTabOptions;
}

/** Opens the route tab that `guardNavTabs` put in history state as a sheet; `LtiFrames` opens an LTI tab's. */
export function RouteTabSheet({ channel, parentRouteId, options }: RouteTabSheetProps) {
  const { t } = useTranslation();
  const close = useCloseTabSheet();
  const id = useTabSheetId();

  const declared = getNavTabCandidates(parentRouteId).some((candidate) => candidate.id === id);
  const tab = resolveNavTabs(parentRouteId, options).find((candidate) => candidate.id === id);
  const RouteComponent = tab && declared && rendersOutsideRoute(parentRouteId, tab.id) ? tabRouteComponent(parentRouteId, tab.id) : undefined;

  // History state that a reload restored may name a tab the person no longer sees
  const closeStale = useEffectEvent(close);
  const stale = !!id && !RouteComponent && (declared || !appConfig.has.ltiPlatform);
  useEffect(() => {
    if (stale) closeStale();
  }, [stale]);

  if (!tab || !RouteComponent) return null;
  return (
    <TabSheet key={tab.id} channel={channel} tabId={tab.id} title={tabText(t, tab)}>
      <Suspense fallback={<PageSpinner />}>
        <RouteComponent />
      </Suspense>
    </TabSheet>
  );
}
