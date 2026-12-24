// review:unreviewed

import { type LinkComponentProps, useNavigate, useRouter, useRouterState } from '@tanstack/react-router';
import { RefreshCwIcon } from 'lucide-react';
import { useEffect, useEffectEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ErrorNotice } from '~/modules/common/error-notice';
import { PageSpinner } from '~/modules/common/spinner';
import type { EnrichedChannel } from '~/modules/entities/types';
import { LtiLaunchFrame } from '~/modules/lti-platform/launch-frame';
import { useLtiTabs } from '~/modules/lti-platform/lti-tabs';
import { Button } from '~/modules/ui/button';

interface LtiTabHostProps {
  channel: EnrichedChannel;
  tabId: string;
  /** Set in a tab dialog, which a gone tab closes and each opening of which launches once. */
  onGone?: () => void;
}

/** A tab gone or switched off sends the person to the channel's landing tab, or closes its dialog. */
export function LtiTabHost({ channel, tabId, onGone }: LtiTabHostProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const router = useRouter();
  const layoutPath = useRouterState({ select: (state) => state.matches.at(-2)?.fullPath });
  const { tabs, query } = useLtiTabs(channel, { fresh: true });
  const tab = tabs.find(({ id }) => id === tabId);
  // Judged on a list fetched since mount: a cached list may predate a tab someone just shared a link to
  const gone = query.isFetchedAfterMount && !query.isFetching && !tab;

  const leave = useEffectEvent(() => {
    if (onGone) return onGone();
    // Cast: a match's fullPath is a plain string; link paths are the loose LinkComponentProps
    if (layoutPath) void navigate({ to: layoutPath as LinkComponentProps['to'], params: true, replace: true });
  });
  useEffect(() => {
    if (gone) leave();
  }, [gone]);

  // On the route, a click on the open tab launches again: Canvas reloads its page on such a click
  const relaunchesOnClick = !onGone;
  const [visit, setVisit] = useState(0);
  useEffect(() => {
    if (!relaunchesOnClick) return;
    return router.subscribe('onBeforeLoad', ({ hrefChanged }) => {
      if (!hrefChanged) setVisit((count) => count + 1);
    });
  }, [router, relaunchesOnClick]);

  // Keyed: each resource link, and each visit of it, starts its own launch
  if (tab) return <LtiLaunchFrame key={`${tab.link.id}-${visit}`} channel={channel} resourceLink={tab.link} />;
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
  return gone ? null : <PageSpinner />;
}
