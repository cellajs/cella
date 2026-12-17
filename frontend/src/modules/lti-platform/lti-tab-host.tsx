// review:unreviewed

import { type LinkComponentProps, useNavigate, useRouter, useRouterState } from '@tanstack/react-router';
import { RefreshCwIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ErrorNotice } from '~/modules/common/error-notice';
import { PageSpinner } from '~/modules/common/spinner';
import type { EnrichedChannel } from '~/modules/entities/types';
import { LtiLaunchFrame } from '~/modules/lti-platform/launch-frame';
import { useLtiTabs } from '~/modules/lti-platform/lti-tabs';
import { Button } from '~/modules/ui/button';

/** A tab gone or switched off sends the person to the channel's landing tab. */
export function LtiTabHost({ channel, tabId }: { channel: EnrichedChannel; tabId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const router = useRouter();
  const layoutPath = useRouterState({ select: (state) => state.matches.at(-2)?.fullPath });
  const { tabs, query } = useLtiTabs(channel, { fresh: true });
  const tab = tabs.find(({ id }) => id === tabId);
  // Judged on a list fetched since mount: a cached list may predate a tab someone just shared a link to
  const gone = query.isFetchedAfterMount && !query.isFetching && !tab;

  useEffect(() => {
    // Cast: a match's fullPath is a plain string; link paths are the loose LinkComponentProps
    if (gone && layoutPath) void navigate({ to: layoutPath as LinkComponentProps['to'], params: true, replace: true });
  }, [gone, layoutPath, navigate]);

  // A click on the open tab launches again: Canvas reloads its page on such a click
  const [visit, setVisit] = useState(0);
  useEffect(
    () =>
      router.subscribe('onBeforeLoad', ({ hrefChanged }) => {
        if (!hrefChanged) setVisit((count) => count + 1);
      }),
    [router],
  );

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
