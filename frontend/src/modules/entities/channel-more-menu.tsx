// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { EllipsisVerticalIcon } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig, type ChannelEntityType } from 'shared';
import { getTools, type PlacementDescriptor, resolvePlacementList, type SlotContexts } from '~/lib/placements';
import { DropdownActionItem, DropdownActionSeparator } from '~/modules/common/dropdowner/dropdown-action-item';
import { dropdowner } from '~/modules/common/dropdowner/dropdowner-store';
import { DropdownerTriggerIcon } from '~/modules/common/dropdowner/trigger-icon';
import { NamedText } from '~/modules/common/named-text';
import { tabText } from '~/modules/common/page/tab-nav-shell';
import { getNavTabCandidates, resolveNavTabs, splitMoreTabs } from '~/modules/common/page/tab-routes';
import { useChannelPlacementOptions } from '~/modules/entities/channel-settings-page';
import { type TabsChannel, useChannelTabOptions } from '~/modules/entities/use-channel-tab-options';
import { findMembership } from '~/modules/me/memberships-cache';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { MembershipRows } from '~/modules/memberships/joined-button';
import { Button } from '~/modules/ui/button';

/** The page's More button: a tab sheet it opened returns focus to it, as the menu row is gone by then. */
export const moreButtonRef: { current: HTMLButtonElement | null } = { current: null };

type MoreChannel<C extends ChannelEntityType> = TabsChannel & SlotContexts[`${C}.more`] & { entityType: C };

interface MorePlacement<C extends ChannelEntityType> extends PlacementDescriptor {
  order: number;
  render: (channel: SlotContexts[`${C}.more`]) => ReactNode;
}

interface ChannelMoreMenuProps<C extends ChannelEntityType> {
  channel: MoreChannel<C>;
  /** The channel's layout route, whose children are its tabs. */
  parentRouteId: string;
}

/** A channel page's More button: the tabs its arrangement lists in `more`, which open as a sheet, then the More slot's tools and the joined state where the app puts it here. Without any it shows nothing. */
export function ChannelMoreMenu<C extends ChannelEntityType>({ channel, parentRouteId }: ChannelMoreMenuProps<C>) {
  const { t } = useTranslation();
  const slot: `${C}.more` = `${channel.entityType}.more`;

  const tabOptions = useChannelTabOptions(channel);
  const tabs = splitMoreTabs(parentRouteId, resolveNavTabs(parentRouteId, tabOptions), tabOptions.slotConfig).more;
  const { data: myMemberships } = useQuery(myMembershipsQueryOptions());
  const membership = findMembership(myMemberships?.results ?? [], channel.id);
  const own: MorePlacement<C>[] =
    membership && appConfig.navigation.joinedState === 'moreMenu'
      ? [{ id: 'membership', label: 'c:membership', order: 90, render: () => <MembershipRows channel={channel} role={membership.role} /> }]
      : [];
  const tools: MorePlacement<C>[] = getTools(slot);
  const rows = resolvePlacementList(slot, [...own, ...tools], useChannelPlacementOptions(channel));

  if (!tabs.length && !rows.length) return null;

  const openMenu = () => {
    const icons = new Map(getNavTabCandidates(parentRouteId).map((candidate) => [candidate.id, candidate.icon]));
    const lead = <NamedText i18nKey="c:resource_named" name={channel.name} values={{ resource: t(`c:${channel.entityType}`) }} />;

    dropdowner.getState().create(
      <>
        {tabs.map((tab) => (
          <DropdownActionItem key={tab.id} icon={icons.get(tab.id)} render={<Link to={tab.path} params={tab.params} resetScroll={false} />}>
            {tabText(t, tab)}
          </DropdownActionItem>
        ))}
        {tabs.length > 0 && rows.length > 0 && <DropdownActionSeparator />}
        {rows.map((row) => (
          <Fragment key={row.id}>{row.render(channel)}</Fragment>
        ))}
      </>,
      { id: `more-menu-${channel.id}`, triggerRef: moreButtonRef, align: 'end', kind: 'menu', lead },
    );
  };

  return (
    <Button ref={moreButtonRef} variant="outline" size="icon-sm" aria-label={t('c:more')} onClick={openMenu}>
      <DropdownerTriggerIcon icon={EllipsisVerticalIcon} />
    </Button>
  );
}
