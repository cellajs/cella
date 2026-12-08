import { Dialog as SheetPrimitive } from '@base-ui/react/dialog';
import { cva } from 'class-variance-authority';
import { type ComponentProps, useRef } from 'react';
import { useStuck } from '~/hooks/use-stuck';
import { type HeaderBarProps, HeaderClose } from '~/modules/ui/dialog';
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
        // `starting:` animates the enter of a kept-mounted sheet, which gets no data-starting-style from Base UI
        'data-closed:opacity-0 data-ending-style:opacity-0 data-starting-style:opacity-0 starting:opacity-0',
        className,
      )}
      {...props}
    />
  );
}

const sheetSideVariants = cva('fixed z-114 transition-transform transition-discrete duration-300 ease-out', {
  variants: {
    side: {
      right:
        'inset-y-0 right-0 h-full w-[95vw] motion-safe:data-ending-style:translate-x-full motion-safe:data-starting-style:translate-x-full sm:w-[90vw] lg:max-w-4xl motion-safe:starting:translate-x-full',
      left: 'inset-y-0 left-0 h-full w-[95vw] motion-safe:data-ending-style:-translate-x-full motion-safe:data-starting-style:-translate-x-full sm:w-[90vw] lg:max-w-4xl motion-safe:starting:-translate-x-full',
      top: 'inset-x-0 top-0 h-auto motion-safe:data-ending-style:-translate-y-full motion-safe:data-starting-style:-translate-y-full motion-safe:starting:-translate-y-full',
      bottom:
        'inset-x-0 bottom-0 h-auto motion-safe:data-ending-style:translate-y-full motion-safe:data-starting-style:translate-y-full motion-safe:starting:translate-y-full',
    },
  },
});

export function SheetContent({
  className,
  children,
  side = 'right',
  overlay = true,
  container,
  autoScrollOnDrag,
  keepMounted,
  ...props
}: SheetPrimitive.Popup.Props & {
  side?: 'top' | 'right' | 'bottom' | 'left';
  overlay?: boolean;
  container?: HTMLElement | null;
  autoScrollOnDrag?: boolean | 'vertical' | 'horizontal';
  keepMounted?: boolean;
}) {
  const content = (
    <SheetPrimitive.Popup
      data-slot="sheet-content"
      data-sheet-layer
      className={cn(
        // Color a sheet through `--sheet-bg`: a bounce of the scroll area reveals the popup behind the content.
        'flex flex-col bg-(--sheet-bg) shadow-lg [--sheet-bg:var(--background)] focus-visible:outline-hidden',
        container ? 'relative size-full' : sheetSideVariants({ side }),
        className,
      )}
      {...props}
    >
      <ScrollArea className="size-full" viewportClassName="touch-pan-y overscroll-none" autoScrollOnDrag={autoScrollOnDrag}>
        {children}
      </ScrollArea>
    </SheetPrimitive.Popup>
  );

  if (container) {
    return (
      <SheetPortal container={container} keepMounted={keepMounted}>
        {content}
      </SheetPortal>
    );
  }

  return (
    <SheetPortal keepMounted={keepMounted}>
      {overlay && <SheetOverlay />}
      {content}
    </SheetPortal>
  );
}

export function SheetHeader({ className, sticky, closeButton = true, children, ...props }: HeaderBarProps) {
  const ref = useRef<HTMLDivElement>(null);
  useStuck(ref, !!sticky);

  return (
    <div
      ref={ref}
      data-slot="sheet-header"
      className={cn('relative flex shrink-0 items-center gap-2 p-4', sticky && 'stuck-edge sticky top-0 z-10 bg-(--sheet-bg)', className)}
      {...props}
    >
      {children}
      {closeButton && <HeaderClose />}
    </div>
  );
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
