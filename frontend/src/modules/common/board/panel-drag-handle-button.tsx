// review:unreviewed

import { ChevronsLeftRightIcon, ChevronsRightLeftIcon, GripVerticalIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useBoardPanel } from '~/modules/common/board/board-drag';
import { useBoardStore } from '~/modules/common/board/board-store';
import { ReorderHandle } from '~/modules/common/reorder-handle/reorder-handle';
import { Button, buttonVariants } from '~/modules/ui/button';
import { Chip } from '~/modules/ui/chip';
import { DropdownMenuItem } from '~/modules/ui/dropdown-menu';
import { cn } from '~/utils/cn';

interface PanelDragHandleButtonProps {
  /** The button's accessible name */
  name: string;
  className?: string;
  icon: ReactNode;
  /** Shown under the pointer while dragging */
  preview?: ReactNode;
  children?: ReactNode;
}

/** A panel header button that collapses the panel and, on a reorderable board, is also its reorder handle. */
export function PanelDragHandleButton({ name, className, icon, preview, children }: PanelDragHandleButtonProps) {
  const { t } = useTranslation();
  const panel = useBoardPanel();
  const reorder = panel?.reorder;
  const isCollapsed = useBoardStore((state) => !!panel && !!state.panelCollapseState[panel.panelId]);

  const content = (
    <>
      <span className="relative inline-flex shrink-0 items-center justify-center">
        <span
          className={cn(
            'inline-flex',
            reorder &&
              'transition-[opacity,filter] group-hover/drag:opacity-30 group-hover/drag:blur-[1px] group-focus/drag:opacity-30 group-focus/drag:blur-[1px]',
          )}
        >
          {icon}
        </span>
        {reorder && (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-opacity group-hover/drag:opacity-100 group-focus/drag:opacity-100">
            <GripVerticalIcon className="size-4 shrink-0" />
          </span>
        )}
      </span>
      {children && <span className="hint-fade-out min-w-0 truncate">{children}</span>}
    </>
  );

  if (!panel || !reorder) {
    return (
      <Button
        variant="ghost"
        // aria-expanded holds the panel's state here; ghost's open-menu fill would mark every open panel
        className={cn('aria-expanded:bg-transparent', className)}
        aria-label={name}
        aria-expanded={panel ? !isCollapsed : undefined}
        onClick={panel?.onToggleCollapsed}
      >
        {content}
      </Button>
    );
  }

  // Destructured: a member passed to `ref` makes the compiler read the whole object as a ref
  const { registerHandle } = reorder;
  const CollapseIcon = isCollapsed ? ChevronsLeftRightIcon : ChevronsRightLeftIcon;

  return (
    <>
      <ReorderHandle
        ref={registerHandle}
        id={panel.panelId}
        name={name}
        index={reorder.index}
        total={reorder.total}
        orientation="horizontal"
        onMove={reorder.onMove}
        onClick={panel.onToggleCollapsed}
        menuItems={
          <DropdownMenuItem onClick={panel.onToggleCollapsed}>
            <CollapseIcon />
            {t(isCollapsed ? 'c:expand' : 'c:collapse')}
          </DropdownMenuItem>
        }
        // A click's focus shows focus-effect's ring too: the focused handle takes ←/→.
        className={cn(
          buttonVariants({ variant: 'ghost' }),
          className,
          'group/drag focus-ring:focus:ring-2 focus:ring-ring focus:ring-offset-background cursor-grab focus:ring-offset-2 active:cursor-grabbing',
        )}
      >
        {content}
      </ReorderHandle>
      {/* Windows fades a drag preview wider than 280px */}
      {reorder.previewContainer && createPortal(<div className="max-w-64">{preview ?? <Chip>{name}</Chip>}</div>, reorder.previewContainer)}
    </>
  );
}
