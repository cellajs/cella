// review:unreviewed

import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { scrollToSectionById } from '~/hooks/scroll-spy';
import { sheeter } from '~/modules/common/sheeter/sheeter-store';
import type { operationLinkOptions, schemaLinkOptions } from '~/modules/docs/helpers/reference-links';
import { clearedOperationSearch } from '~/modules/docs/operations/operations-filter';
import { SidebarLeaf } from '~/modules/docs/sidebar/docs-sidebar-section';
import { docsSidebarSheetId } from '~/modules/docs/sidebar/docs-sidebar-sheet';
import { isModifiedClick } from '~/utils/is-modified-click';

interface SidebarHashItemProps {
  link: ReturnType<typeof operationLinkOptions> | ReturnType<typeof schemaLinkOptions>;
  isActive: boolean;
  /** The page's search hides this section: the link clears the search, and the queued scroll waits for the section. */
  isHidden?: boolean;
  children: ReactNode;
}

export function SidebarHashItem({ link, isActive, isHidden, children }: SidebarHashItemProps) {
  return (
    <SidebarLeaf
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
    </SidebarLeaf>
  );
}
