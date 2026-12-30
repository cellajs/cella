// review:unreviewed

import { Outlet } from '@tanstack/react-router';
import { Suspense } from 'react';
import { appConfig } from 'shared';
import { FocusViewContainer } from '~/modules/common/focus-view';
import type { PageHeaderContent } from '~/modules/common/page/header';
import { PageTabNav } from '~/modules/common/page/tab-nav';
import { requireChannelTabsRouteId } from '~/modules/common/page/tab-routes';
import { ScrollReset } from '~/modules/common/scroll-reset';
import { RouteTabSheet } from '~/modules/entities/tab-sheet';
import { type TabsChannel, useChannelTabOptions } from '~/modules/entities/use-channel-tab-options';
import { AddLtiTab } from '~/modules/lti-platform/add-lti-tab';
import { lazyNamed } from '~/utils/lazy-named';

const LtiFrames = lazyNamed(() => import('~/modules/lti-platform/lti-frames'), 'LtiFrames');

interface ChannelPageTabsProps {
  /** The page's header, whose entity is the channel. */
  header: PageHeaderContent & { entity: TabsChannel };
}

/** A channel page's tab bar, the tab it shows, its LTI tabs' frames and a More menu tab opened over it as a sheet. */
export function ChannelPageTabs({ header }: ChannelPageTabsProps) {
  const channel = header.entity;
  const parentRouteId = requireChannelTabsRouteId(channel.entityType);
  const tabOptions = useChannelTabOptions(channel);

  return (
    <ScrollReset>
      <PageTabNav header={header} parentRouteId={parentRouteId} end={<AddLtiTab channel={channel} />} {...tabOptions} />
      <FocusViewContainer>
        <Outlet />
        {appConfig.has.ltiPlatform && (
          <Suspense>
            <LtiFrames key={channel.id} channel={channel} parentRouteId={parentRouteId} slotConfig={tabOptions.slotConfig} />
          </Suspense>
        )}
      </FocusViewContainer>
      <RouteTabSheet channel={channel} parentRouteId={parentRouteId} options={tabOptions} />
    </ScrollReset>
  );
}
