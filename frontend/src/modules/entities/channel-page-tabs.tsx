// review:unreviewed

import { Outlet } from '@tanstack/react-router';
import { FocusViewContainer } from '~/modules/common/focus-view';
import type { PageHeaderContent } from '~/modules/common/page/header';
import { PageTabNav } from '~/modules/common/page/tab-nav';
import { ScrollReset } from '~/modules/common/scroll-reset';
import { type TabsChannel, useChannelTabOptions } from '~/modules/entities/use-channel-tab-options';
import { AddLtiTab } from '~/modules/lti-platform/add-lti-tab';

interface ChannelPageTabsProps {
  /** The page's header, whose entity is the channel. */
  header: PageHeaderContent & { entity: TabsChannel };
  /** The channel's layout route, whose children are its tabs. */
  parentRouteId: string;
}

/** A channel page's tab bar and the tab it shows. */
export function ChannelPageTabs({ header, parentRouteId }: ChannelPageTabsProps) {
  const channel = header.entity;
  const tabOptions = useChannelTabOptions(channel);

  return (
    <ScrollReset>
      <PageTabNav header={header} parentRouteId={parentRouteId} end={<AddLtiTab channel={channel} />} {...tabOptions} />
      <FocusViewContainer>
        <Outlet />
      </FocusViewContainer>
    </ScrollReset>
  );
}
