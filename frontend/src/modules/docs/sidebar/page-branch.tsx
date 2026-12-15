// review:unreviewed

import { Link } from '@tanstack/react-router';
import { useId } from 'react';
import { getSection, scrollToSectionById } from '~/hooks/scroll-spy';
import { ExpandRow } from '~/modules/common/row-expand-toggle';
import { sheeter } from '~/modules/common/sheeter/sheeter-store';
import { ActiveIndicator } from '~/modules/docs/sidebar/active-indicator';
import { SidebarLeaf, SidebarRail } from '~/modules/docs/sidebar/docs-sidebar-section';
import { closeSidebarSheetAndNavigate, docsSidebarSheetId } from '~/modules/docs/sidebar/docs-sidebar-sheet';
import { type DocPage, pageSectionId } from '~/modules/page/content';
import { Collapsible, CollapsibleContent } from '~/modules/ui/collapsible';
import { SidebarMenuItem } from '~/modules/ui/sidebar';
import { cn } from '~/utils/cn';
import { isModifiedClick } from '~/utils/is-modified-click';

export interface PageNode {
  page: DocPage;
  children: PageNode[];
}

interface PageBranchProps {
  node: PageNode;
  variant: 'root' | 'parent';
  activePageId: string | undefined;
  expandedIds: ReadonlySet<string>;
  onToggle: (id: string) => void;
}

/** Tier 0 (root) and tier 1 (parent) page rows, both collapsible. */
export function PageBranch({ node, variant, activePageId, expandedIds, onToggle }: PageBranchProps) {
  const { page, children } = node;
  const hasChildren = children.length > 0;
  const isExpanded = expandedIds.has(page.id);
  const isActive = activePageId === page.id;
  const isExpanderOnly = page.renderMode === 'nodeOnly' && hasChildren;
  const isRoot = variant === 'root';
  const layoutId = useId();
  const activeChildIndex = isRoot ? -1 : children.findIndex((child) => child.page.id === activePageId);

  const toggle = () => onToggle(page.id);
  const rowClass = cn(
    'w-full justify-start',
    isRoot
      ? 'data-[active=true]:bg-accent data-[active=true]:font-semibold'
      : 'focus-inset no-focus-ring:h-9 text-muted-foreground data-[active=true]:bg-accent data-[active=true]:text-foreground data-[expanded=true]:text-foreground h-8 pl-5 font-normal data-[active=true]:font-medium',
  );

  return (
    <Collapsible
      open={hasChildren && isExpanded}
      render={<SidebarMenuItem className={isRoot ? 'group/page-root' : 'group/page-parent'} data-expanded={isExpanded} />}
    >
      <ExpandRow
        className={isRoot ? 'sidebar-sticky-row' : undefined}
        isExpanded={isExpanded}
        onToggle={toggle}
        expandable={hasChildren}
        render={
          isExpanderOnly ? (
            // A page without content of its own: the whole row toggles its children
            <button type="button" data-expanded={isExpanded} className={rowClass} onClick={toggle} />
          ) : (
            <Link
              to="/docs/page/$"
              params={{ _splat: page.id }}
              preload="intent"
              draggable={false}
              data-active={isActive}
              data-expanded={isExpanded}
              className={rowClass}
              onClick={(event) => {
                if (isModifiedClick(event)) return;
                // On the active page a click at the top collapses the subtree; further down a click scrolls back up
                if (hasChildren && isExpanded && isActive) {
                  event.preventDefault();
                  if (getSection() === pageSectionId) {
                    toggle();
                  } else {
                    scrollToSectionById(pageSectionId);
                    sheeter.getState().remove(docsSidebarSheetId);
                  }
                  return;
                }
                if (hasChildren && !isExpanded) toggle();
                // On mobile the sheet closes only on leaf navigation, so children revealed by an expand stay visible
                if (!hasChildren) closeSidebarSheetAndNavigate(event);
              }}
            />
          )
        }
      >
        <span className="truncate">{page.name}</span>
      </ExpandRow>
      {!isRoot && <SidebarRail expanded={isExpanded} line={hasChildren} lineClassName="bottom-2" />}

      {hasChildren && (
        <CollapsibleContent>
          {isRoot ? (
            // A <ul> keeps the nested SidebarMenuItem <li> rows off this row's own <li> (invalid HTML)
            <ul className="no-focus-ring:gap-0 flex flex-col gap-1 py-1">
              {children.map((child) => (
                <PageBranch key={child.page.id} node={child} variant="parent" {...{ activePageId, expandedIds, onToggle }} />
              ))}
            </ul>
          ) : (
            <div className="relative flex flex-col py-1">
              <ActiveIndicator activeIndex={activeChildIndex} layoutId={layoutId} />
              {children.map((child) => (
                <PageLeaf key={child.page.id} page={child.page} isActive={child.page.id === activePageId} />
              ))}
            </div>
          )}
        </CollapsibleContent>
      )}
    </Collapsible>
  );
}

function PageLeaf({ page, isActive }: { page: DocPage; isActive: boolean }) {
  return (
    <SidebarLeaf
      className="data-[active=true]:bg-accent"
      render={<Link to="/docs/page/$" params={{ _splat: page.id }} preload="intent" data-active={isActive} onClick={closeSidebarSheetAndNavigate} />}
    >
      <span className="truncate">{page.name}</span>
    </SidebarLeaf>
  );
}
