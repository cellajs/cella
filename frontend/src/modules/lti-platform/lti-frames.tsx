// review:unreviewed

import { useIsFetching } from '@tanstack/react-query';
import { useRouterState } from '@tanstack/react-router';
import { Fragment, useEffect, useEffectEvent, useState } from 'react';
import type { SlotToolsConfig } from 'shared/tools-config';
import { isRecord } from 'shared/utils/as-record';
import { useDelayedFlag } from '~/hooks/use-delayed-flag';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { isTouchInteraction } from '~/lib/input-modality';
import { usePageVisible } from '~/lib/page-visibility';
import { showsInMoreMenu, tabRouteComponent } from '~/modules/common/page/tab-routes';
import { TabSheet } from '~/modules/entities/tab-sheet';
import type { TabsChannel } from '~/modules/entities/use-channel-tab-options';
import { ltiFrameStore } from '~/modules/lti-platform/lti-frame-store';
import { LtiTabHost, type LtiTabPlace, useOpenLtiTabs } from '~/modules/lti-platform/lti-tab-host';
import { useLtiTabs } from '~/modules/lti-platform/lti-tabs';
import { dayMs } from '~/utils/format-date';

interface LoadedTab {
  tabId: string;
  place: LtiTabPlace;
  /** Stays loaded while hidden: only a tool that asks to be pinned knows to stay quiet out of view. */
  keeps: boolean;
}

const sameTab = (a: LoadedTab, b: LoadedTab) => a.tabId === b.tabId && a.place === b.place;

/** Each loaded tab holds a whole app in memory. */
const maxHiddenTabs = 2;

/** A tab opened within this time is likely opened again. */
const recentlyOpenedMs = 30 * dayMs;

/** The page's own content goes first: no query or route load for this long. */
const settledPageMs = 500;

/** A phone has less memory to spare, and a metered connection less data. */
const mayLoadAhead = () =>
  !isTouchInteraction() && !('connection' in navigator && isRecord(navigator.connection) && navigator.connection.saveData === true);

interface LtiFramesProps {
  channel: TabsChannel;
  /** The channel's layout route, whose children are its tabs. */
  parentRouteId: string;
  slotConfig?: SlotToolsConfig;
}

/**
 * The channel page's loaded LTI tabs: the open one, those the person left, and once the page settles those they are
 * likely to open. Each stays where it was added: a frame that moves in the document loads again.
 */
export function LtiFrames({ channel, parentRouteId, slotConfig }: LtiFramesProps) {
  const openIds = useOpenLtiTabs();
  const { tabs } = useLtiTabs(channel);
  const [loaded, setLoaded] = useState<LoadedTab[]>([]);
  const [settled, setSettled] = useState(false);

  const openTabs = (['page', 'sheet'] as const).flatMap((place): LoadedTab[] => {
    const tabId = openIds[place];
    // The More menu's route tabs open in a sheet too
    return tabId && !tabRouteComponent(parentRouteId, tabId) ? [{ tabId, place, keeps: false }] : [];
  });
  const isOpen = (tab: LoadedTab) => openTabs.some((open) => sameTab(open, tab));

  // Set while rendering: the tab opens in the same frame as its page
  const hidden = loaded.filter((tab) => !isOpen(tab) && tab.keeps && tabs.some(({ id }) => id === tab.tabId)).slice(-maxHiddenTabs);
  const opened = openTabs.filter((open) => !loaded.some((tab) => sameTab(open, tab)));
  const kept = loaded.filter((tab) => isOpen(tab) || hidden.includes(tab));
  if (opened.length || kept.length < loaded.length) setLoaded([...kept, ...opened]);

  const loadAhead = () => {
    setSettled(true);
    if (!mayLoadAhead()) return;
    const { fitByResourceLink } = ltiFrameStore.getState();
    const openedAt = ({ link }: (typeof tabs)[number]) => (fitByResourceLink[link.id]?.pinned ? fitByResourceLink[link.id].openedAt : 0);
    const likely = tabs
      .filter((tab) => openedAt(tab) > Date.now() - recentlyOpenedMs && !loaded.some(({ tabId }) => tabId === tab.id))
      .sort((a, b) => openedAt(b) - openedAt(a))
      .slice(0, maxHiddenTabs - hidden.length);
    const place = (tabId: string) => (showsInMoreMenu(parentRouteId, tabId, slotConfig) ? 'sheet' : 'page');
    setLoaded([...loaded, ...likely.map(({ id }) => ({ tabId: id, place: place(id), keeps: true }) satisfies LoadedTab)]);
  };

  // An open tab still on its way goes first too
  const waits = settled || loaded.some(({ keeps }) => !keeps);

  return (
    <>
      {!waits && <OncePageSettles onSettled={loadAhead} />}
      {loaded.map((tab) => {
        const { tabId, place } = tab;
        const host = (
          <LtiTabHost
            channel={channel}
            tabId={tabId}
            place={place}
            onPinned={() => setLoaded((all) => all.map((each) => (sameTab(each, tab) ? { ...each, keeps: true } : each)))}
            onExpire={() => setLoaded((all) => all.filter((each) => !sameTab(each, tab)))}
          />
        );
        const key = `${place}-${tabId}`;
        if (place === 'page') return <Fragment key={key}>{host}</Fragment>;
        return (
          <TabSheet key={key} channel={channel} tabId={tabId} title={tabs.find(({ id }) => id === tabId)?.title} open={isOpen(tab)} keepMounted>
            {host}
          </TabSheet>
        );
      })}
    </>
  );
}

/** Calls `onSettled` once the page is quiet, in view and online. */
function OncePageSettles({ onSettled }: { onSettled: () => void }) {
  const isFetching = useIsFetching() > 0;
  const isLoading = useRouterState({ select: (state) => state.isLoading });
  const isVisible = usePageVisible();
  const isOnline = useOnlineManager();
  const isSettled = useDelayedFlag(!isFetching && !isLoading && isVisible && isOnline, settledPageMs);

  const settle = useEffectEvent(onSettled);
  useEffect(() => {
    if (isSettled) settle();
  }, [isSettled]);

  return null;
}
