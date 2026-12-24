// review:unreviewed

import { Outlet } from '@tanstack/react-router';
import type { ChannelEntityType } from 'shared';
import type { SlotContexts } from '~/lib/placements';
import { FocusViewContainer } from '~/modules/common/focus-view';
import type { PageHeaderContent } from '~/modules/common/page/header';
import { PageTabNav } from '~/modules/common/page/tab-nav';
import { ScrollReset } from '~/modules/common/scroll-reset';
import { TabSheet } from '~/modules/entities/tab-sheet';
import { type TabsChannel, useChannelTabOptions } from '~/modules/entities/use-channel-tab-options';
import { AddLtiTab } from '~/modules/lti-platform/add-lti-tab';

interface ChannelPageTabsProps<C extends ChannelEntityType> {
  /** The page's header, whose entity is the channel; its slot context types what a sheet tab's tool renders. */
  header: PageHeaderContent & { entity: TabsChannel & SlotContexts[`${C}.tabs`] & { entityType: C } };
  /** The channel's layout route, whose children are its tabs. */
  parentRouteId: string;
}

/** A channel page's tab bar, the tab it shows and a More menu tab opened over it as a sheet. */
export function ChannelPageTabs<C extends ChannelEntityType>({ header, parentRouteId }: ChannelPageTabsProps<C>) {
  const channel = header.entity;
  const tabOptions = useChannelTabOptions(channel);

  return (
    <ScrollReset>
      <PageTabNav header={header} parentRouteId={parentRouteId} end={<AddLtiTab channel={channel} />} {...tabOptions} />
      <FocusViewContainer>
        <Outlet />
      </FocusViewContainer>
      {/* Explicit: inferred from the header's `ChannelBase`, the type would narrow to the template's one channel type */}
      <TabSheet<C> channel={channel} parentRouteId={parentRouteId} options={tabOptions} />
    </ScrollReset>
  );
}
