// review status:unreviewed

import type { ChannelEntityType } from 'shared';
import { settledAfterMountMs, useDelayedFlag } from '~/hooks/use-delayed-flag';
import { MenuSheetDraggableItem } from '~/modules/navigation/menu-sheet/draggable-item';
import { type MenuGroup, sortAndFilterMenu } from '~/modules/navigation/menu-sheet/helpers/menu-rows';
import { MenuSheetNoItems } from '~/modules/navigation/menu-sheet/items-list';
import type { UserMenuItem } from '~/modules/navigation/types';

interface MenuSheetItemsListEditProps {
  items: UserMenuItem[];
  entityType: ChannelEntityType;
  group: MenuGroup;
  /** Runs before a row of this list hides; returns true when the row waits for the Hidden list to open. */
  prepareHide?: () => boolean;
  isSubmenu?: boolean;
}

export function MenuSheetItemsListEdit({ items, entityType, group, prepareHide, isSubmenu = false }: MenuSheetItemsListEditProps) {
  // A row that mounts once the list is on screen arrived by a show or a create, and unfolds its submenu
  const isShown = useDelayedFlag(true, settledAfterMountMs);

  if (!isSubmenu && items.length === 0) return <MenuSheetNoItems entityType={entityType} />;

  const filteredItems = sortAndFilterMenu(items, group);

  return filteredItems.map((item) => (
    <MenuSheetDraggableItem
      key={item.id}
      {...{ item, prepareHide }}
      siblings={filteredItems}
      listItems={items}
      isSubitem={isSubmenu}
      isArriving={isShown}
    />
  ));
}
