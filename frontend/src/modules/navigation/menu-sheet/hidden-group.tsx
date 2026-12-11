// review status:unreviewed

import { dropTargetForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { ArchiveIcon, ChevronDownIcon, EyeOffIcon } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type ChannelEntityType, isChannelHideable } from 'shared';
import { CountBadge } from '~/modules/common/count-badge';
import { FoldingChevron } from '~/modules/navigation/menu-sheet/folding-chevron';
import { menuListMotion } from '~/modules/navigation/menu-sheet/helpers/menu-list-motion';
import { foldedToggleLabel, hiddenDropData, isCompactRow, isMenuItemDragData } from '~/modules/navigation/menu-sheet/helpers/menu-rows';
import { RowEndSlot } from '~/modules/navigation/menu-sheet/row-end-slot';
import { SubmenuConnector } from '~/modules/navigation/menu-sheet/submenu-connector';
import type { UserMenuItem } from '~/modules/navigation/types';
import { useUnseenCount } from '~/modules/seen/use-unseen-count';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

interface MenuSheetHiddenToggleProps {
  /** Type of the folded rows: the toggle's label matches their text size and weight. */
  entityType: ChannelEntityType;
  isSubmenu?: boolean;
  onToggle: () => void;
  /** Nothing drops on an `archived` toggle. */
  variant?: 'hidden' | 'archived';
  count: number;
  isOpen: boolean;
  /** In view the unseen count sums `channelIds`; in edit `dropItems` may drop on the toggle to cross. */
  mode: { type: 'view'; channelIds: string[] } | { type: 'edit'; dropItems?: UserMenuItem[] };
}

const emptyChannelIds: string[] = [];

function MenuSheetHiddenToggle({ entityType, isSubmenu = false, onToggle, variant, count, mode, isOpen }: MenuSheetHiddenToggleProps) {
  const { t } = useTranslation();
  const isArchived = variant === 'archived';
  const channelIds = mode.type === 'view' ? mode.channelIds : emptyChannelIds;
  const dropItems = mode.type === 'edit' && !isArchived ? mode.dropItems : undefined;
  const unseenCount = useUnseenCount(channelIds);
  const dropRef = useRef<HTMLDivElement>(null);
  const [dropAction, setDropAction] = useState<'hide' | 'show' | null>(null);

  const Icon = isArchived ? ArchiveIcon : EyeOffIcon;
  const label = dropAction ? t(`c:drop_to_${dropAction}`) : t(isArchived ? 'c:archived' : 'c:hidden');
  const showsBadge = unseenCount > 0 && !isOpen;
  const isCompact = isCompactRow(entityType, isSubmenu);

  useEffect(() => {
    const element = dropRef.current;
    if (!element || !dropItems) return;
    return dropTargetForElements({
      element,
      canDrop: ({ source: { data } }) =>
        isMenuItemDragData(data) && isChannelHideable(data.item.entityType) && dropItems.some((item) => item.id === data.item.id),
      getData: () => hiddenDropData,
      onDragEnter: ({ source: { data } }) => {
        if (isMenuItemDragData(data)) setDropAction(data.item.membership.hidden ? 'show' : 'hide');
      },
      onDragLeave: () => setDropAction(null),
      onDrop: () => setDropAction(null),
    });
  }, [dropItems]);

  return (
    <div
      ref={dropRef}
      className="group/hidden relative"
      data-submenu={isSubmenu}
      data-compact={isCompact}
      data-has-hidden={count > 0}
      data-hidden-visible={isOpen}
    >
      <Button
        onClick={onToggle}
        disabled={count < 1 && !dropAction}
        variant="ghost"
        aria-expanded={isOpen}
        aria-label={isOpen || dropAction ? undefined : foldedToggleLabel(t, label, count, unseenCount)}
        // Borderless: the icon centers on the avatars above and the label starts where their names do
        className={cn(
          'group/chevron-host text-faint-foreground hover:text-faint-foreground aria-expanded:text-faint-foreground aria-expanded:hover:bg-hover w-full gap-0 border-0 p-0 pr-3 ring-offset-0 transition duration-300 ring-inset group-data-[submenu=true]/hidden:h-8 aria-expanded:bg-transparent',
          dropAction && 'bg-muted aria-expanded:bg-muted ring-primary ring-2',
        )}
      >
        <span className="flex w-14 items-center justify-center py-2">
          <Icon className="group-data-[submenu=true]/hidden:size-3.5" />
        </span>
        <span className="text-md min-w-0 grow truncate py-2 pr-2 pl-1 text-left leading-5 font-medium group-data-[compact=true]/hidden:text-sm group-data-[compact=true]/hidden:font-normal">
          {label}
        </span>
        {showsBadge && (
          <RowEndSlot>
            <CountBadge count={unseenCount} variant="muted" className="shrink-0" />
          </RowEndSlot>
        )}
        <FoldingChevron
          icon={ChevronDownIcon}
          folded={showsBadge}
          className="ml-3 transition duration-200 group-data-[has-hidden=false]/hidden:hidden group-data-[hidden-visible=true]/hidden:rotate-180 motion-reduce:transition-none"
        />
      </Button>
      {/* In a submenu the connector joins the last row above, down to 0.5625rem above the icon */}
      <SubmenuConnector className="-top-2 hidden h-4.25 group-data-[submenu=true]/hidden:flex" />
    </div>
  );
}

interface MenuSheetHiddenGroupProps extends MenuSheetHiddenToggleProps {
  /** Travels with the moving row it sits under. */
  movesWithRow?: boolean;
  children: ReactNode;
}

/** A Hidden or Archived toggle with its rows, in a section or a row's submenu. */
export function MenuSheetHiddenGroup({ movesWithRow, children, ...toggleProps }: MenuSheetHiddenGroupProps) {
  const { count, isOpen } = toggleProps;

  // State attributes sit on the toggle: on this wrapper, a submenu toggle in an open Hidden list would match them too
  return (
    <div>
      {/* Travels with the rows a hide or show shifts; `layoutDependency` keeps other changes of place instant */}
      <motion.div layout="position" layoutDependency={movesWithRow ? undefined : count}>
        <MenuSheetHiddenToggle {...toggleProps} />
      </motion.div>
      <AnimatePresence initial={false}>
        {/* An empty list stays open, which lets a first hidden row move in without waiting for an unfold */}
        {(isOpen || !count) && (
          <motion.ul key="hidden" {...menuListMotion}>
            {children}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}
