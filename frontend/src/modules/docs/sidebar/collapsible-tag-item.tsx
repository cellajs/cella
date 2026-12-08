import { Link, useNavigate } from '@tanstack/react-router';
import { memo, type ReactNode } from 'react';
import { scrollToSectionById } from '~/hooks/scroll-spy-store';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { expandRowLinkClass, handleExpandKeys, RowExpandToggle } from '~/modules/common/row-expand-toggle';
import { clearedOperationSearch } from '~/modules/docs/operations/operations-filter';
import { StruckText } from '~/modules/docs/operations/switched-off-badge';
import { ActiveIndicator } from '~/modules/docs/sidebar/active-indicator';
import { SidebarRail } from '~/modules/docs/sidebar/docs-sidebar-section';
import { Collapsible, CollapsibleContent } from '~/modules/ui/collapsible';
import { SidebarMenuItem } from '~/modules/ui/sidebar';
import { cn } from '~/utils/cn';

const tagTypeConfig = {
  operations: {
    linkTo: '/docs/operations' as const,
    getSearch: (collapse: boolean, name: string) => ({ operationTag: collapse ? undefined : name }),
  },
  schemas: {
    linkTo: '/docs/schemas' as const,
    getSearch: (collapse: boolean, name: string) => ({ schemaTag: collapse ? undefined : name }),
  },
};

interface CollapsibleTagItemProps<T> {
  type: keyof typeof tagTypeConfig;
  tag: { name: string; count: number };
  items: T[];
  isExpanded: boolean;
  /** The tag or one of its items is in view. */
  isActive: boolean;
  /** The tag's own section is current, not one of its items. */
  isAtTag: boolean;
  /** True on the tag's page. Elsewhere the row only links to the page. */
  isOnRoute: boolean;
  /** The page's search hides this tag: its link clears the search. */
  isHidden?: boolean;
  /** Every operation under the tag is switched off. */
  isOff?: boolean;
  activeItemIndex: number;
  layoutId: string;
  renderItem: (item: T, isActive: boolean) => ReactNode;
  itemKey: (item: T) => string;
  /** On hover while collapsed. */
  onPrerender?: () => void;
}

function CollapsibleTagItemBase<T>({
  type,
  tag,
  items,
  isExpanded,
  isActive,
  isAtTag,
  isOnRoute,
  isHidden,
  isOff,
  activeItemIndex,
  layoutId,
  renderItem,
  itemKey,
  onPrerender,
}: CollapsibleTagItemProps<T>) {
  const isMobile = useBreakpointBelow('md', false);
  const navigate = useNavigate();
  const { linkTo, getSearch } = tagTypeConfig[type];
  const hash = `tag/${tag.name}`;
  // A click collapses the tag only at the tag itself; elsewhere the click scrolls to the tag and keeps it open
  const collapseOnClick = isExpanded && isAtTag;

  // The page opens the tag's details from the same search param, which gives each item a section to scroll to
  const toggle = () =>
    navigate({ to: '.', search: (prev) => ({ ...prev, ...getSearch(isExpanded, tag.name) }), hash: true, replace: true, resetScroll: false });

  return (
    <Collapsible open={isExpanded} render={<SidebarMenuItem className="group/tag" data-expanded={isExpanded} data-active={isActive} />}>
      <div className="group/expand-row relative" onMouseEnter={!isExpanded ? onPrerender : undefined}>
        <Link
          to={linkTo}
          search={(prev) => ({ ...prev, ...getSearch(collapseOnClick, tag.name), ...(isHidden && clearedOperationSearch) })}
          hash={hash}
          replace
          resetScroll={false}
          draggable={false}
          aria-expanded={isOnRoute ? isExpanded : undefined}
          className={cn(
            expandRowLinkClass,
            'focus-inset no-focus-ring:h-9 text-muted-foreground group-data-[active=true]/tag:bg-accent group-data-[expanded=true]/tag:text-foreground h-8 w-full justify-start pl-5 font-normal group-data-[active=true]/tag:font-medium',
            isOnRoute && 'pr-9',
          )}
          onKeyDown={isOnRoute ? (event) => handleExpandKeys(event, isExpanded, toggle) : undefined}
          // Leaves the mobile sheet open, so expanding a tag shows its items
          onClick={() => requestAnimationFrame(() => scrollToSectionById(hash))}
        >
          <span className="truncate">
            <StruckText struck={isOff}>{tag.name}</StruckText>
          </span>
          <span className="text-faint-foreground text-xs opacity-0 transition-opacity group-data-[expanded=true]/tag:hidden sm:group-hover/expand-row:opacity-100">
            {tag.count}
          </span>
        </Link>
        {isOnRoute && <RowExpandToggle isExpanded={isExpanded} onToggle={toggle} />}
      </div>
      <SidebarRail expanded={isExpanded} lineClassName="bottom-3" />
      <CollapsibleContent>
        <div className="relative flex flex-col py-1">
          <ActiveIndicator activeIndex={activeItemIndex} layoutId={layoutId} isMobile={isMobile} />
          {items.map((item, index) => (
            <div key={itemKey(item)}>{renderItem(item, activeItemIndex === index)}</div>
          ))}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

const collapsibleTagItemEqual = <T,>(prev: CollapsibleTagItemProps<T>, next: CollapsibleTagItemProps<T>) =>
  prev.type === next.type &&
  prev.isActive === next.isActive &&
  prev.isAtTag === next.isAtTag &&
  prev.isOnRoute === next.isOnRoute &&
  prev.isHidden === next.isHidden &&
  prev.isOff === next.isOff &&
  prev.isExpanded === next.isExpanded &&
  prev.activeItemIndex === next.activeItemIndex &&
  prev.tag === next.tag &&
  prev.items === next.items;

// `memo` drops the generic type parameter, which the cast restores
export const CollapsibleTagItem = memo(CollapsibleTagItemBase, collapsibleTagItemEqual) as typeof CollapsibleTagItemBase;
