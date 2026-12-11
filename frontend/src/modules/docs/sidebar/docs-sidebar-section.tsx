// review status:unreviewed

import type { ReactNode } from 'react';
import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel } from '~/modules/ui/sidebar';
import { cn } from '~/utils/cn';
import { tw } from '~/utils/tw';

/** Opaque: rows scrolling under the sticky row's translucent hover fill stay hidden. */
export const sidebarStickyRowClass = tw('bg-card sticky top-2 z-10');

interface SidebarRailProps {
  expanded: boolean;
  /** Draws the line down the children while expanded; a row without children has the bullet alone */
  line?: boolean;
  /** Where the line ends above the next row, as a `bottom-*` class */
  lineClassName: string;
}

/** Render after the row: inside the row the rail moves on press, and before the row a hover fill covers the rail. */
export function SidebarRail({ expanded, line = true, lineClassName }: SidebarRailProps) {
  return (
    <>
      {line && expanded && (
        <div className={cn('no-focus-ring:top-5 bg-muted-foreground/30 pointer-events-none absolute top-4.5 left-2.5 w-px', lineClassName)} />
      )}
      <div
        className={cn(
          'no-focus-ring:top-4 bg-muted-foreground/30 pointer-events-none absolute top-3.5 left-[0.53rem] size-1 rounded-full',
          expanded && 'bg-muted-foreground/60',
        )}
      />
    </>
  );
}

interface DocsSidebarSectionProps {
  label: string;
  action?: ReactNode;
  children: ReactNode;
}

/** Every section insets its rows alike: bullets and guidelines align across sections. */
export function DocsSidebarSection({ label, action, children }: DocsSidebarSectionProps) {
  return (
    <SidebarGroup>
      <div className="flex items-center gap-3 px-4 pr-1 pb-1">
        <SidebarGroupLabel className="p-0 text-xs">{label}</SidebarGroupLabel>
        {action}
      </div>
      <SidebarGroupContent>
        <SidebarGroup className="no-focus-ring:gap-0 gap-1 p-1 pt-0">{children}</SidebarGroup>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
