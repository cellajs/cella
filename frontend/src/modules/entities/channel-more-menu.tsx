// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { EllipsisIcon } from 'lucide-react';
import { Fragment, type ReactNode, type RefObject, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig, type ChannelEntityType } from 'shared';
import { getTools, type PlacementDescriptor, resolvePlacementList, type SlotContexts } from '~/lib/placements';
import { DropdownActionItem, DropdownActionSeparator } from '~/modules/common/dropdowner/dropdown-action-item';
import { dropdowner } from '~/modules/common/dropdowner/dropdowner-store';
import { DropdownerTriggerIcon } from '~/modules/common/dropdowner/trigger-icon';
import type { IconComponent } from '~/modules/common/icons/types';
import { NamedText } from '~/modules/common/named-text';
import { tabText } from '~/modules/common/page/tab-nav-shell';
import { getNavTabCandidates, type PageTab, resolveNavTabs, splitMoreTabs } from '~/modules/common/page/tab-routes';
import { useChannelPlacementOptions } from '~/modules/entities/channel-settings-page';
import { moreMenuTriggerRef } from '~/modules/entities/tab-sheet';
import { type TabsChannel, useChannelTabOptions } from '~/modules/entities/use-channel-tab-options';
import { findMembership } from '~/modules/me/memberships-cache';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { JoinedButton, MembershipRows } from '~/modules/memberships/joined-button';
import { Button } from '~/modules/ui/button';

type MoreChannel<C extends ChannelEntityType> = TabsChannel & SlotContexts[`${C}.more`] & { entityType: C };

interface MorePlacement<C extends ChannelEntityType> extends PlacementDescriptor {
  order: number;
  render: (channel: SlotContexts[`${C}.more`]) => ReactNode;
  button?: (channel: SlotContexts[`${C}.more`]) => ReactNode;
}

/** The template's own placement in the More slot: the viewer's membership, which `buttons` can turn back into the Joined button. */
function useMembershipPlacement<C extends ChannelEntityType>(channel: MoreChannel<C>): MorePlacement<C>[] {
  const { data: myMemberships } = useQuery(myMembershipsQueryOptions());
  const membership = findMembership(myMemberships?.results ?? [], channel.id);
  if (!membership) return [];

  return [
    {
      id: 'membership',
      label: 'c:membership',
      order: 90,
      render: () => <MembershipRows channel={channel} role={membership.role} />,
      button: () => <JoinedButton channel={channel} role={membership.role} iconOnlyOnPhone />,
    },
  ];
}

interface MoreTabRowProps {
  tab: PageTab;
  icon?: IconComponent;
  triggerRef: RefObject<HTMLButtonElement | null>;
}

function MoreTabRow({ tab, icon, triggerRef }: MoreTabRowProps) {
  const { t } = useTranslation();
  return (
    <DropdownActionItem
      icon={icon}
      render={<Link to={tab.path} params={tab.params} resetScroll={false} />}
      onSelect={() => {
        moreMenuTriggerRef.current = triggerRef.current;
      }}
    >
      {tabText(t, tab)}
    </DropdownActionItem>
  );
}

interface ChannelMoreMenuProps<C extends ChannelEntityType> {
  channel: MoreChannel<C>;
  /** The channel's layout route, whose children are its tabs. */
  parentRouteId: string;
}

/**
 * A channel page's More button and the More slot tools its arrangement lists in `buttons`. The menu holds the tabs listed in `more`,
 * which open as a sheet, then the slot's other tools. Renders nothing when it has nothing to show.
 */
export function ChannelMoreMenu<C extends ChannelEntityType>({ channel, parentRouteId }: ChannelMoreMenuProps<C>) {
  const { t } = useTranslation();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const slot: `${C}.more` = `${channel.entityType}.more`;

  const tabOptions = useChannelTabOptions(channel);
  const tabs = splitMoreTabs(parentRouteId, resolveNavTabs(parentRouteId, tabOptions), tabOptions.slotConfig).more;

  const membership = useMembershipPlacement(channel);
  const tools: MorePlacement<C>[] = getTools(slot);
  const placements = resolvePlacementList(slot, [...membership, ...tools], useChannelPlacementOptions(channel));

  const buttonIds = appConfig.arrangements[slot]?.buttons ?? [];
  const buttons = placements.flatMap(({ id, button }) => (button && buttonIds.includes(id) ? [{ id, button }] : []));
  const rows = placements.filter((placement) => !buttons.some((shown) => shown.id === placement.id));
  const hasMenu = tabs.length > 0 || rows.length > 0;

  if (!buttons.length && !hasMenu) return null;

  const openMenu = () => {
    const icons = new Map(getNavTabCandidates(parentRouteId).map((candidate) => [candidate.id, candidate.icon]));
    const lead = <NamedText i18nKey="c:resource_named" name={channel.name} values={{ resource: t(`c:${channel.entityType}`) }} />;

    dropdowner.getState().create(
      <>
        {tabs.map((tab) => (
          <MoreTabRow key={tab.id} tab={tab} icon={icons.get(tab.id)} triggerRef={triggerRef} />
        ))}
        {tabs.length > 0 && rows.length > 0 && <DropdownActionSeparator />}
        {rows.map((row) => (
          <Fragment key={row.id}>{row.render(channel)}</Fragment>
        ))}
      </>,
      { id: `more-menu-${channel.id}`, triggerRef, align: 'end', kind: 'menu', lead },
    );
  };

  const afterTitle = appConfig.navigation.moreMenu === 'title';

  return (
    <div className="flex items-center gap-2">
      {buttons.map(({ id, button }) => (
        <Fragment key={id}>{button(channel)}</Fragment>
      ))}
      {hasMenu && (
        <Button
          ref={triggerRef}
          variant={afterTitle ? 'ghost' : 'outline'}
          size={afterTitle ? 'icon-xs' : 'icon-sm'}
          // Beside the name it keeps the name's line height
          className={afterTitle ? '-my-1' : undefined}
          aria-label={t('c:more')}
          onClick={openMenu}
        >
          <DropdownerTriggerIcon icon={EllipsisIcon} />
        </Button>
      )}
    </div>
  );
}
