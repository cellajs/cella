// review:unreviewed

import { useNavigate, useRouter } from '@tanstack/react-router';
import { Suspense, useEffect, useEffectEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig, type ChannelEntityType } from 'shared';
import type { SlotContexts } from '~/lib/placements';
import { SlotTabHost } from '~/modules/common/page/slot-tab-host';
import { tabText } from '~/modules/common/page/tab-nav-shell';
import {
  getNavTabCandidates,
  type NavTabOptions,
  rendersOutsideRoute,
  resolveNavTabs,
  tabRouteComponent,
  useTabSheet,
} from '~/modules/common/page/tab-routes';
import { sheeter } from '~/modules/common/sheeter/sheeter-store';
import { PageSpinner } from '~/modules/common/spinner';
import type { TabsChannel } from '~/modules/entities/use-channel-tab-options';
import { tw } from '~/utils/tw';

/** The More button whose menu row opens the next tab sheet; that sheet returns focus to it, as the row is gone by then. */
export const moreMenuTriggerRef: { current: HTMLButtonElement | null } = { current: null };

interface TabSheetProps<C extends ChannelEntityType> {
  channel: TabsChannel & SlotContexts[`${C}.tabs`] & { entityType: C };
  /** The channel's layout route, whose children are its tabs. */
  parentRouteId: string;
  /** The tab bar's options: a declared tab shows only while the bar would show it. */
  options: NavTabOptions;
}

/** Opens the More menu tab that `guardNavTabs` put in history state as a sheet over the tab on screen; closing it returns to that tab. */
export function TabSheet<C extends ChannelEntityType>({ channel, parentRouteId, options }: TabSheetProps<C>) {
  const { t } = useTranslation();
  const router = useRouter();
  const navigate = useNavigate();
  const { id, backgroundBelow } = useTabSheet();

  const tab = id === undefined ? undefined : resolveNavTabs(parentRouteId, options).find((candidate) => candidate.id === id);
  const declared = id !== undefined && getNavTabCandidates(parentRouteId).some((candidate) => candidate.id === id);
  // A data tab's host reads its own fresh list and closes the sheet when the tab is gone
  const shows = id !== undefined && rendersOutsideRoute(parentRouteId, id) && (declared ? !!tab : appConfig.has.ltiPlatform);
  const sheetId = id === undefined ? undefined : `tab-sheet-${channel.id}-${id}`;

  const close = () => {
    if (backgroundBelow) return router.history.back();
    // Without state or mask: the URL shows the tab on screen again
    void navigate({ href: router.state.location.publicHref, replace: true, resetScroll: false });
  };

  const content = (tabId: string) => {
    const RouteComponent = tabRouteComponent(parentRouteId, tabId);
    const slot: `${C}.tabs` = `${channel.entityType}.tabs`;
    return (
      <div className="container w-full">
        <Suspense fallback={<PageSpinner />}>
          {RouteComponent ? <RouteComponent /> : <SlotTabHost slot={slot} toolId={tabId} context={channel} onGone={close} />}
        </Suspense>
      </div>
    );
  };

  const open = useEffectEvent((openId: string, tabId: string) => {
    // Read once: a sheet a URL opened has no trigger to return to
    const triggerRef = { current: moreMenuTriggerRef.current };
    moreMenuTriggerRef.current = null;
    sheeter.getState().create(content(tabId), {
      id: openId,
      triggerRef,
      side: 'right',
      title: tab && tabText(t, tab),
      className: tw('max-w-full'),
      // The history state decides: a navigation that drops it closes the sheet in the cleanup below
      keepOnRouteChange: true,
      onClose: (isCleanup) => {
        if (!isCleanup) close();
      },
    });
  });

  useEffect(() => {
    if (!sheetId || !id || !shows) return;

    let cancelled = false;
    // A cleanup in the same tick cancels the open, as StrictMode's simulated remount does.
    queueMicrotask(() => {
      if (!cancelled) open(sheetId, id);
    });

    return () => {
      cancelled = true;
      sheeter.getState().remove(sheetId, { isCleanup: true });
    };
  }, [sheetId, id, shows]);

  // The sheet holds its content as created: a changed channel passes into it again
  const refresh = useEffectEvent(() => {
    if (sheetId && id && sheeter.getState().get(sheetId)) sheeter.getState().update(sheetId, { content: content(id) });
  });
  useEffect(() => {
    refresh();
  }, [channel]);

  // History state that a reload restored may name a tab the person no longer sees
  const closeStale = useEffectEvent(close);
  const stale = !!id && !shows;
  useEffect(() => {
    if (stale) closeStale();
  }, [stale]);

  return null;
}
