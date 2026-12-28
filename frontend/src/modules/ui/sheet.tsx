// review:reviewed by:flipvanhaaren (2026-12-16, fecc0bb4)

import { Dialog as SheetPrimitive } from '@base-ui/react/dialog';
import { cva } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { HeaderBar, type HeaderBarProps } from '~/modules/ui/dialog';
import { ScrollArea } from '~/modules/ui/scroll-area';
import { cn } from '~/utils/cn';

export function Sheet({ ...props }: SheetPrimitive.Root.Props) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />;
}

export function SheetTrigger({ ...props }: SheetPrimitive.Trigger.Props) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}

export function SheetClose({ ...props }: SheetPrimitive.Close.Props) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />;
}

function SheetPortal({ ...props }: SheetPrimitive.Portal.Props) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />;
}

function SheetOverlay({ className, ...props }: SheetPrimitive.Backdrop.Props) {
  return (
    <SheetPrimitive.Backdrop
      data-slot="sheet-overlay"
      className={cn(
        'bg-overlay fixed inset-0 z-113 transition-opacity transition-discrete duration-300',
        'data-closed:opacity-0 data-ending-style:opacity-0 data-starting-style:opacity-0 starting:opacity-0',
        className,
      )}
      {...props}
    />
  );
}

const sheetSideVariants = cva('fixed z-114 transition-transform transition-discrete duration-300 ease-out', {
  variants: {
    // Past the edge, where a frame in the sheet reads as out of view: at the edge itself Firefox and Safari still count it in
    keepMounted: { true: 'data-closed:not-data-ending-style:invisible' },
    side: {
      right:
        'inset-y-0 right-0 h-full w-[95vw] motion-safe:data-ending-style:translate-x-full motion-safe:data-starting-style:translate-x-full sm:w-[90vw] lg:max-w-4xl motion-safe:starting:translate-x-full',
      left: 'inset-y-0 left-0 h-full w-[95vw] motion-safe:data-ending-style:-translate-x-full motion-safe:data-starting-style:-translate-x-full sm:w-[90vw] lg:max-w-4xl motion-safe:starting:-translate-x-full',
      top: 'inset-x-0 top-0 h-auto motion-safe:data-ending-style:-translate-y-full motion-safe:data-starting-style:-translate-y-full motion-safe:starting:-translate-y-full',
      bottom:
        'inset-x-0 bottom-0 h-auto motion-safe:data-ending-style:translate-y-full motion-safe:data-starting-style:translate-y-full motion-safe:starting:translate-y-full',
    },
  },
  compoundVariants: [
    { keepMounted: true, side: 'right', className: 'data-closed:not-data-ending-style:translate-x-[calc(100%+2rem)]' },
    { keepMounted: true, side: 'left', className: 'data-closed:not-data-ending-style:-translate-x-[calc(100%+2rem)]' },
    { keepMounted: true, side: 'top', className: 'data-closed:not-data-ending-style:-translate-y-[calc(100%+2rem)]' },
    { keepMounted: true, side: 'bottom', className: 'data-closed:not-data-ending-style:translate-y-[calc(100%+2rem)]' },
  ],
});

interface SheetContentProps extends SheetPrimitive.Popup.Props {
  side?: 'top' | 'right' | 'bottom' | 'left';
  overlay?: boolean;
  /** Keeps the closed sheet rendered out of view, which loads and sizes what is in it. */
  keepMounted?: boolean;
}

export function SheetContent({ className, children, side = 'right', overlay = true, keepMounted, ...props }: SheetContentProps) {
  return (
    <SheetPortal keepMounted={keepMounted}>
      {overlay && <SheetOverlay />}
      <SheetPrimitive.Popup
        data-slot="sheet-content"
        data-sheet-layer
        // A kept sheet stays rendered while closed: Base UI would give it `display: none`
        hidden={false}
        className={cn(
          'flex flex-col bg-(--sheet-bg) shadow-lg [--sheet-bg:var(--background)] focus-visible:outline-hidden',
          sheetSideVariants({ side, keepMounted }),
          className,
        )}
        {...props}
      >
        <ScrollArea className="size-full" viewportClassName="touch-pan-y overscroll-none" autoScrollOnDrag="vertical" disableViewportTabStop>
          {children}
        </ScrollArea>
      </SheetPrimitive.Popup>
    </SheetPortal>
  );
}

export function SheetHeader({ className, sticky, ...props }: HeaderBarProps) {
  return <HeaderBar data-slot="sheet-header" sticky={sticky} className={cn('p-4', sticky && 'bg-(--sheet-bg)', className)} {...props} />;
}

export function SheetFooter({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="sheet-footer" className={cn('mt-auto flex flex-col gap-2 p-4', className)} {...props} />;
}

export function SheetTitle({ className, ...props }: SheetPrimitive.Title.Props) {
  return <SheetPrimitive.Title data-slot="sheet-title" className={cn('text-foreground font-semibold', className)} {...props} />;
}

export function SheetDescription({ className, ...props }: SheetPrimitive.Description.Props) {
  return <SheetPrimitive.Description data-slot="sheet-description" className={cn('text-muted-foreground px-4 pb-4 text-sm', className)} {...props} />;
}
