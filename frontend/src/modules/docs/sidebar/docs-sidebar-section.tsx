// review:unreviewed

import type { ReactNode } from 'react';
import { Button, type ButtonProps } from '~/modules/ui/button';
import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel } from '~/modules/ui/sidebar';
import { cn } from '~/utils/cn';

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

/** A leaf row starts right of its parent's rail: the row's fill never covers the rail. */
export function SidebarLeaf({ className, ...props }: ButtonProps) {
  return (
    <Button
      variant="nav"
      size="xs"
      className={cn('no-focus-ring:h-9 data-[active=true]:text-foreground ml-4 flex w-auto gap-2 pl-2 data-[active=true]:font-medium', className)}
      {...props}
    />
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
