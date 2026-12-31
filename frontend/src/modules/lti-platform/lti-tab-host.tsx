// review:unreviewed

import { type LinkComponentProps, useNavigate, useRouter, useRouterState } from '@tanstack/react-router';
import { RefreshCwIcon } from 'lucide-react';
import { useEffect, useEffectEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ErrorNotice } from '~/modules/common/error-notice';
import { useTabLocation } from '~/modules/common/page/tab-guard';
import { keepTabSheetOverTab, readTabSheet, useTabSheetId } from '~/modules/common/page/tab-sheet-state';
import { PageSpinner } from '~/modules/common/spinner';
import { useCloseTabSheet } from '~/modules/entities/tab-sheet';
import type { EnrichedChannel } from '~/modules/entities/types';
import { LtiLaunchFrame } from '~/modules/lti-platform/launch-frame';
import { useLtiTabs } from '~/modules/lti-platform/lti-tabs';
import { Button } from '~/modules/ui/button';

/** A bar tab has the page to itself, a More menu tab its sheet. */
export type LtiTabPlace = 'page' | 'sheet';

interface LtiTabHostProps {
  channel: EnrichedChannel;
  tabId: string;
  place: LtiTabPlace;
  onPinned: () => void;
  onExpire: () => void;
}

/** How long a tab the person left stays loaded: a return within it shows the page as it was. */
const hiddenTabMs = 10 * 60 * 1000;

/** One loaded LTI tab, open or not. A tab gone or switched off sends the person to the channel's landing tab, or closes its sheet. */
export function LtiTabHost({ channel, tabId, place, onPinned, onExpire }: LtiTabHostProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const router = useRouter();
  const closeTabSheet = useCloseTabSheet();
  const layoutPath = useRouterState({ select: (state) => state.matches.at(-2)?.fullPath });
  const open = useOpenLtiTabs()[place] === tabId;
  const [launch, setLaunch] = useState({ visit: 0, ahead: !open });
  const launchAgain = () => setLaunch(({ visit }) => ({ visit: visit + 1, ahead: false }));

  const { tabs, query } = useLtiTabs(channel);
  const tab = tabs.find(({ id }) => id === tabId);
  // Judged on a list fetched since the tab opened: a cached list may predate a tab someone just shared a link to
  const gone = open && query.isFetchedAfterMount && !query.isFetching && !tab;

  const checkList = useEffectEvent(() => void query.refetch({ cancelRefetch: false }));
  const expire = useEffectEvent(onExpire);
  useEffect(() => {
    if (open) checkList();
  }, [open]);
  useEffect(() => {
    if (open) return;
    const timer = setTimeout(expire, hiddenTabMs);
    return () => clearTimeout(timer);
  }, [open]);

  const leave = useEffectEvent(() => {
    if (place === 'sheet') return closeTabSheet();
    // Cast: a match's fullPath is a plain string; link paths are the loose LinkComponentProps
    const to = layoutPath as LinkComponentProps['to'];
    if (to) void navigate({ to, params: true, replace: true, ...keepTabSheetOverTab(router.state.location) });
  });
  useEffect(() => {
    if (gone) leave();
  }, [gone]);

  // On the page, a click on the open tab launches again: Canvas reloads its page on such a click
  const relaunch = useEffectEvent(launchAgain);
  const relaunchesOnClick = open && place === 'page';
  useEffect(() => {
    if (!relaunchesOnClick) return;
    return router.subscribe('onBeforeLoad', ({ hrefChanged, fromLocation, toLocation }) => {
      // A tab sheet opens and closes over the same address
      if (!hrefChanged && !readTabSheet(fromLocation?.state) && !readTabSheet(toLocation.state)) relaunch();
    });
  }, [router, relaunchesOnClick]);

  if (tab) {
    // Keyed: each resource link, and each visit of it, starts its own launch
    return (
      <LtiLaunchFrame
        key={`${tab.link.id}-${launch.visit}`}
        channel={channel}
        resourceLink={tab.link}
        open={open}
        ahead={launch.ahead}
        hides={place === 'page' && !open}
        onPinned={onPinned}
        onStoppedAhead={launchAgain}
      />
    );
  }
  if (!open || gone) return null;
  if (query.isError) {
    return (
      <ErrorNotice boundary="app" error={query.error}>
        <Button onClick={() => query.refetch()} loading={query.isFetching}>
          <RefreshCwIcon />
          {t('c:try_again')}
        </Button>
      </ErrorNotice>
    );
  }
  return <PageSpinner />;
}

/** The LTI tab each place shows; the page's stays open under a sheet. */
export function useOpenLtiTabs(): Record<LtiTabPlace, string | undefined> {
  const { dataTabId } = useTabLocation();
  return { page: dataTabId, sheet: useTabSheetId() };
}
