// review status:unreviewed

import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { scrollToSectionById } from '~/hooks/scroll-spy-store';
import { sheeter } from '~/modules/common/sheeter/use-sheeter';
import type { operationLinkOptions, schemaLinkOptions } from '~/modules/docs/helpers/reference-links';
import { clearedOperationSearch } from '~/modules/docs/operations/operations-filter';
import { docsSidebarSheetId } from '~/modules/docs/sidebar/docs-sidebar-sheet';
import { Button } from '~/modules/ui/button';
import { isModifiedClick } from '~/utils/is-modified-click';
import { tw } from '~/utils/tw';

interface SidebarHashItemProps {
  link: ReturnType<typeof operationLinkOptions> | ReturnType<typeof schemaLinkOptions>;
  isActive: boolean;
  /** The page's search hides this section: the link clears the search, and the queued scroll waits for the section. */
  isHidden?: boolean;
  children: ReactNode;
}

/** A leaf row starts right of its parent's rail: the row's fill never covers the rail. */
export const sidebarLeafClass = tw('no-focus-ring:h-9 data-[active=true]:text-foreground ml-4 flex w-auto gap-2 pl-2 data-[active=true]:font-medium');

export function SidebarHashItem({ link, isActive, isHidden, children }: SidebarHashItemProps) {
  return (
    <Button
      variant="nav"
      size="xs"
      className={sidebarLeafClass}
      render={
        <Link
          {...link}
          search={isHidden ? (prev) => ({ ...prev, ...clearedOperationSearch, ...link.search }) : link.search}
          replace
          resetScroll={false}
          data-active={isActive}
          onClick={(event) => {
            if (isModifiedClick(event)) return;
            if (!isHidden) event.preventDefault();
            scrollToSectionById(link.hash);
            sheeter.getState().remove(docsSidebarSheetId);
          }}
        />
      }
    >
      {children}
    </Button>
  );
}
