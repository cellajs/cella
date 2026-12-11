// review status:unreviewed

import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import { draggable, dropTargetForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { pointerOutsideOfPreview } from '@atlaskit/pragmatic-drag-and-drop/element/pointer-outside-of-preview';
import { setCustomNativeDragPreview } from '@atlaskit/pragmatic-drag-and-drop/element/set-custom-native-drag-preview';
import { attachClosestEdge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge/attach-closest-edge';
import { extractClosestEdge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge/extract-closest-edge';
import type { Edge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/types';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getMenuSection } from '~/lib/entity-modules';
import { DropIndicator } from '~/modules/common/drop-indicator';
import { EntityChip } from '~/modules/common/entity-chip';
import { followReorderFocus } from '~/modules/common/reorder-handle/reorder-handle';
import { menuListMotion, menuRowLandSeconds } from '~/modules/navigation/menu-sheet/helpers/menu-list-motion';
import { canMove, isMenuItemDragData, isSubmenuShown, menuGroup, useSubmenuGroupOpen } from '~/modules/navigation/menu-sheet/helpers/menu-rows';
import { useMenuRowMoves } from '~/modules/navigation/menu-sheet/helpers/use-menu-row-moves';
import { MenuSheetHiddenGroup } from '~/modules/navigation/menu-sheet/hidden-group';
import { MenuSheetItemEdit } from '~/modules/navigation/menu-sheet/item-edit';
import { MenuSheetItemsListEdit } from '~/modules/navigation/menu-sheet/items-list-edit';
import type { UserMenuItem } from '~/modules/navigation/types';
import { cn } from '~/utils/cn';
import { getDraggableItemData } from '~/utils/get-draggable-item-data';

interface MenuSheetDraggableItemProps {
  item: UserMenuItem;
  siblings: UserMenuItem[];
  /** All rows of the list, hidden and archived included; archived rows take no drop. */
  listItems: UserMenuItem[];
  isSubitem: boolean;
  /** True when the list is on screen already; read at mount to tell a newly shown row from the list's opening rows. */
  isArriving: boolean;
  prepareHide?: () => boolean;
}

export function MenuSheetDraggableItem({ item, siblings, listItems, isSubitem, isArriving, prepareHide }: MenuSheetDraggableItemProps) {
  const dragRef = useRef<HTMLDivElement>(null);
  const [closestEdge, setClosestEdge] = useState<Edge | null>(null);
  const [previewContainer, setPreviewContainer] = useState<HTMLElement | null>(null);

  // A row mounted into a list already on screen arrived by a show: it travels in before its submenu unfolds
  const [hasArrived] = useState(isArriving);
  const [isSubmenuHiddenVisible, setSubmenuHiddenVisible] = useSubmenuGroupOpen(item.id, 'hidden');
  const [isSubmenuArchivedVisible, setSubmenuArchivedVisible] = useSubmenuGroupOpen(item.id, 'archived');
  const [isFolding, setIsFolding] = useState(false);

  const hiddenSubitemCount = item.submenu?.filter((sub) => menuGroup(sub) === 'hidden').length ?? 0;
  const archivedSubitemCount = item.submenu?.filter((sub) => menuGroup(sub) === 'archived').length ?? 0;
  const hasSubmenu = isSubmenuShown(item);

  const moves = useMenuRowMoves({
    item,
    siblings,
    listItems,
    // The submenu folds away before the row moves to the hidden rows; a closed Hidden list opens first the same way
    prepareHide: () => {
      const opensHidden = prepareHide?.() ?? false;
      if (!hasSubmenu) return opensHidden;
      setIsFolding(true);
      return true;
    },
  });

  const prepareSubitemHide = () => {
    if (isSubmenuHiddenVisible) return false;
    setSubmenuHiddenVisible(true);
    return !!hiddenSubitemCount;
  };

  // The dragged row runs the drop: its own submenu folds and its own list opens the Hidden list.
  const handleDrop = useEffectEvent((target: Record<string | symbol, unknown> | undefined) => {
    followReorderFocus(item.id);
    if (target) moves.dropOn(target);
  });

  useEffect(() => {
    const element = dragRef.current;
    if (!element) return;
    const data = getDraggableItemData(item, item.membership.displayOrder, 'menuItem', item.entityType);
    return combine(
      draggable({
        element,
        dragHandle: element,
        canDrag: () => canMove(item, siblings),
        getInitialData: () => data,
        onDrop: ({ location }) => handleDrop(location.current.dropTargets[0]?.data),
        // The native preview would snapshot the whole row with its submenu
        onGenerateDragPreview: ({ nativeSetDragImage }) => {
          setCustomNativeDragPreview({
            nativeSetDragImage,
            getOffset: pointerOutsideOfPreview({ x: '8px', y: '4px' }),
            render({ container }) {
              setPreviewContainer(container);
              return () => setPreviewContainer(null);
            },
          });
        },
      }),
      dropTargetForElements({
        element,
        canDrop: ({ source: { data: dragged } }) =>
          !item.archived &&
          isMenuItemDragData(dragged) &&
          dragged.item.id !== item.id &&
          listItems.some((listItem) => listItem.id === dragged.item.id),
        getIsSticky: () => true,
        getData: ({ input }) => attachClosestEdge(data, { element, input, allowedEdges: ['top', 'bottom'] }),
        onDrag: ({ self }) => setClosestEdge(extractClosestEdge(self.data)),
        onDrop: () => setClosestEdge(null),
        onDragLeave: () => setClosestEdge(null),
      }),
    );
  }, [item, siblings, listItems]);

  return (
    <li className={cn('relative', isSubitem ? 'group/row' : 'group/parent')} data-icon={!!getMenuSection(item.entityType)?.icon}>
      <div ref={dragRef}>
        <MenuSheetItemEdit item={item} siblings={siblings} isSubitem={isSubitem} isArriving={hasArrived} moves={moves} />
        <AnimatePresence initial={hasArrived}>
          {hasSubmenu && (
            <motion.div
              key="submenu"
              {...menuListMotion}
              animate={{ ...menuListMotion.animate, transition: { ...menuListMotion.transition, delay: hasArrived ? menuRowLandSeconds : 0 } }}
              // A motion height exit collapses the block for a frame, which jumps a sheet scrolled to its end
              className={cn(
                'grid transition-[grid-template-rows] duration-200 ease-in-out',
                isFolding ? 'grid-rows-[0fr] *:overflow-hidden *:opacity-0' : 'grid-rows-[1fr]',
              )}
            >
              <div className="min-h-0 min-w-0 transition-opacity duration-200">
                <ul>
                  <MenuSheetItemsListEdit
                    entityType={item.submenu[0].entityType}
                    items={item.submenu ?? []}
                    group="active"
                    prepareHide={prepareSubitemHide}
                    isSubmenu
                  />
                </ul>
                <MenuSheetHiddenGroup
                  entityType={item.submenu[0].entityType}
                  isSubmenu
                  isOpen={isSubmenuHiddenVisible}
                  onToggle={() => setSubmenuHiddenVisible(!isSubmenuHiddenVisible)}
                  count={hiddenSubitemCount}
                  mode={{ type: 'edit', dropItems: item.submenu }}
                  movesWithRow
                >
                  <MenuSheetItemsListEdit entityType={item.submenu[0].entityType} items={item.submenu ?? []} group="hidden" isSubmenu />
                </MenuSheetHiddenGroup>
                {!!archivedSubitemCount && (
                  <MenuSheetHiddenGroup
                    entityType={item.submenu[0].entityType}
                    variant="archived"
                    isSubmenu
                    isOpen={isSubmenuArchivedVisible}
                    onToggle={() => setSubmenuArchivedVisible(!isSubmenuArchivedVisible)}
                    count={archivedSubitemCount}
                    mode={{ type: 'edit' }}
                    movesWithRow
                  >
                    <MenuSheetItemsListEdit entityType={item.submenu[0].entityType} items={item.submenu ?? []} group="archived" isSubmenu />
                  </MenuSheetHiddenGroup>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      {closestEdge && <DropIndicator className="h-0.5" edge={closestEdge} />}
      {/* Windows fades a drag preview wider than 280px */}
      {previewContainer &&
        createPortal(
          <div className="max-w-64">
            <EntityChip entity={item} icon={getMenuSection(item.entityType)?.icon} />
          </div>,
          previewContainer,
        )}
    </li>
  );
}
