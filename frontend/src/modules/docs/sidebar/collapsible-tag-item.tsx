// review status:unreviewed

import { Link, useNavigate } from '@tanstack/react-router';
import { memo, type ReactNode } from 'react';
import { scrollToSectionById } from '~/hooks/scroll-spy-store';
import { expandRowLinkClass, handleExpandKeys, RowExpandToggle } from '~/modules/common/row-expand-toggle';
import { type DocsReference, docsReferences } from '~/modules/docs/helpers/reference-links';
import { ActiveIndicator } from '~/modules/docs/sidebar/active-indicator';
import { SidebarRail } from '~/modules/docs/sidebar/docs-sidebar-section';
import { Collapsible, CollapsibleContent } from '~/modules/ui/collapsible';
import { SidebarMenuItem } from '~/modules/ui/sidebar';
import { cn } from '~/utils/cn';

interface CollapsibleTagItemProps<T> {
  reference: DocsReference;
  /** Search the link clears, for a tag the page's search hides. A module constant: the row's `memo` compares it by identity. */
  clearSearch?: Record<string, undefined>;
  /** The tag's name as the row shows it. */
  label: ReactNode;
  tag: { name: string; count: number };
  items: T[];
  isExpanded: boolean;
  /** The tag or one of its items is in view. */
  isActive: boolean;
  /** The tag's own section is current, not one of its items. */
  isAtTag: boolean;
  /** True on the tag's page. Elsewhere the row only links to the page. */
  isOnRoute: boolean;
  activeItemIndex: number;
  layoutId: string;
  renderItem: (item: T, isActive: boolean) => ReactNode;
  itemKey: (item: T) => string;
  /** On hover while collapsed. */
  onPrerender?: () => void;
}

function CollapsibleTagItemBase<T>({
  reference,
  clearSearch,
  label,
  tag,
  items,
  isExpanded,
  isActive,
  isAtTag,
  isOnRoute,
  activeItemIndex,
  layoutId,
  renderItem,
  itemKey,
  onPrerender,
}: CollapsibleTagItemProps<T>) {
  const navigate = useNavigate();
  const { route, tagParam } = docsReferences[reference];
  const tagSearch = (collapse: boolean) => ({ [tagParam]: collapse ? undefined : tag.name });
  const hash = `tag/${tag.name}`;
  // A click collapses the tag only at the tag itself; elsewhere the click scrolls to the tag and keeps it open
  const collapseOnClick = isExpanded && isAtTag;

  // The page opens the tag's details from the same search param, which gives each item a section to scroll to
  const toggle = () =>
    navigate({ to: '.', search: (prev) => ({ ...prev, ...tagSearch(isExpanded) }), hash: true, replace: true, resetScroll: false });

  return (
    <Collapsible open={isExpanded} render={<SidebarMenuItem className="group/tag" data-expanded={isExpanded} data-active={isActive} />}>
      <div className="group/expand-row relative" onMouseEnter={!isExpanded ? onPrerender : undefined}>
        <Link
          to={route}
          search={(prev) => ({ ...prev, ...tagSearch(collapseOnClick), ...clearSearch })}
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
          <span className="truncate">{label}</span>
          <span className="text-faint-foreground text-xs opacity-0 transition-opacity group-data-[expanded=true]/tag:hidden sm:group-hover/expand-row:opacity-100">
            {tag.count}
          </span>
        </Link>
        {isOnRoute && <RowExpandToggle isExpanded={isExpanded} onToggle={toggle} />}
      </div>
      <SidebarRail expanded={isExpanded} lineClassName="bottom-3" />
      <CollapsibleContent>
        <div className="relative flex flex-col py-1">
          <ActiveIndicator activeIndex={activeItemIndex} layoutId={layoutId} />
          {items.map((item, index) => (
            <div key={itemKey(item)}>{renderItem(item, activeItemIndex === index)}</div>
          ))}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

const collapsibleTagItemEqual = <T,>(prev: CollapsibleTagItemProps<T>, next: CollapsibleTagItemProps<T>) =>
  prev.reference === next.reference &&
  prev.clearSearch === next.clearSearch &&
  prev.label === next.label &&
  prev.isActive === next.isActive &&
  prev.isAtTag === next.isAtTag &&
  prev.isOnRoute === next.isOnRoute &&
  prev.isExpanded === next.isExpanded &&
  prev.activeItemIndex === next.activeItemIndex &&
  prev.tag === next.tag &&
  prev.items === next.items;

// `memo` drops the generic type parameter, which the cast restores
export const CollapsibleTagItem = memo(CollapsibleTagItemBase, collapsibleTagItemEqual) as typeof CollapsibleTagItemBase;
