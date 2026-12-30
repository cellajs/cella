// review:unreviewed

import { useMatchRoute } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { ChannelEntityType } from 'shared';
import { getMenuSection } from '~/lib/entity-modules';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import { showsChannelTabsInMenu } from '~/modules/common/page/tab-routes';
import { getChannelRoute } from '~/modules/entities/channel-route';
import { MenuSheetChannelTabs } from '~/modules/navigation/menu-sheet/channel-tabs';
import { isSubmenuShown, type MenuGroup, menuGroup, sortAndFilterMenu, useSubmenuGroupOpen } from '~/modules/navigation/menu-sheet/helpers/menu-rows';
import { menuUnseenChannelIds } from '~/modules/navigation/menu-sheet/helpers/use-menu-item-unseen-count';
import { MenuSheetHiddenGroup } from '~/modules/navigation/menu-sheet/hidden-group';
import { MenuSheetItem } from '~/modules/navigation/menu-sheet/item';
import type { UserMenuItem } from '~/modules/navigation/types';

interface MenuSheetItemsListProps {
  items: UserMenuItem[];
  entityType: ChannelEntityType;
  group: MenuGroup;
  isSubmenu?: boolean;
  /** Unseen counts by row id, for rows that count nothing themselves. */
  rowCounts?: Map<string, number>;
}

export function MenuSheetItemsList({ items, entityType, group, isSubmenu = false, rowCounts }: MenuSheetItemsListProps) {
  if (items.length === 0) return <MenuSheetNoItems entityType={entityType} />;

  return sortAndFilterMenu(items, group).map((item) => {
    const hasSubmenu = isSubmenuShown(item);
    return (
      <li key={item.id} className={isSubmenu ? 'group/row' : 'group/parent'} data-icon={!!getMenuSection(item.entityType)?.icon}>
        <MenuSheetItem item={item} isSubitem={isSubmenu} unseenCount={rowCounts?.get(item.id)} />
        {showsChannelTabsInMenu(item.entityType) && <OpenChannelTabs channel={item} />}
        {hasSubmenu && (
          <>
            <ul>
              <MenuSheetItemsList entityType={item.submenu[0].entityType} items={item.submenu} group="active" isSubmenu />
            </ul>
            <SubmenuGroup submenu={item.submenu} itemId={item.id} group="hidden" />
            <SubmenuGroup submenu={item.submenu} itemId={item.id} group="archived" />
          </>
        )}
      </li>
    );
  });
}

function OpenChannelTabs({ channel }: { channel: UserMenuItem }) {
  const matchRoute = useMatchRoute();
  const { to, params } = getChannelRoute(channel);
  if (!matchRoute({ to, params, fuzzy: true })) return null;

  return <MenuSheetChannelTabs channel={channel} className="py-1 pl-12" />;
}

interface SubmenuGroupProps {
  submenu: UserMenuItem[];
  itemId: string;
  group: Exclude<MenuGroup, 'active'>;
}

/** A row's hidden or archived sub-rows behind a toggle, which carries their unseen count. */
function SubmenuGroup({ submenu, itemId, group }: SubmenuGroupProps) {
  const [isOpen, setIsOpen] = useSubmenuGroupOpen(itemId, group);
  const groupItems = submenu.filter((sub) => menuGroup(sub) === group);
  if (!groupItems.length) return null;

  return (
    <MenuSheetHiddenGroup
      entityType={submenu[0].entityType}
      variant={group}
      isSubmenu
      isOpen={isOpen}
      onToggle={() => setIsOpen(!isOpen)}
      count={groupItems.length}
      mode={{ type: 'view', channelIds: groupItems.flatMap((sub) => menuUnseenChannelIds(sub, false)) }}
    >
      <MenuSheetItemsList entityType={submenu[0].entityType} items={submenu} group={group} isSubmenu />
    </MenuSheetHiddenGroup>
  );
}

export function MenuSheetNoItems({ entityType }: { entityType: ChannelEntityType }) {
  const { t } = useTranslation();
  const description = getMenuSection(entityType)?.emptyText;

  return (
    <li>
      <ContentPlaceholder size="sm" title="c:no_resource_yet" titleOptions={{ resource: t(entityType, { count: 0 }) }} description={description} />
    </li>
  );
}
