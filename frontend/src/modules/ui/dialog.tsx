// review:reviewed by:flipvanhaaren (2026-12-16, 366f5b3e)

import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import type { ComponentProps } from 'react';
import { CloseButton } from '~/modules/ui/close-button';
import { useStuck } from '~/modules/ui/use-stuck';
import { cn } from '~/utils/cn';
import { tw } from '~/utils/tw';

const phoneScreenClass = tw(
  'max-sm:m-0 max-sm:h-(--visual-viewport-height,100dvh) max-sm:max-h-none max-sm:w-full max-sm:content-start max-sm:self-start max-sm:overflow-y-auto max-sm:rounded-none max-sm:border-0 max-sm:pt-[calc(1rem+env(safe-area-inset-top))] max-sm:shadow-none max-sm:ring-0',
);

const phoneMotionClass = tw('max-sm:duration-350 max-sm:data-ending-style:duration-250');

const phoneRiseClass = tw(
  'max-sm:[--phone-rise:144px] max-sm:motion-safe:data-ending-style:translate-y-(--phone-rise) max-sm:motion-safe:starting:translate-y-(--phone-rise)',
);

/** Ends a full screen dialog at the on-screen keyboard. */
function followVisualViewport(element: HTMLDivElement) {
  const viewport = window.visualViewport;
  if (!viewport) return;

  const update = () => element.style.setProperty('--visual-viewport-height', `${viewport.height}px`);
  update();
  viewport.addEventListener('resize', update);
  return () => viewport.removeEventListener('resize', update);
}

export function Dialog({ ...props }: DialogPrimitive.Root.Props) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

export function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

export function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({ className, ...props }: DialogPrimitive.Backdrop.Props) {
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      className={cn(
        'bg-overlay fixed inset-0 z-115 transition-opacity duration-200 in-[.sheeter-open]:z-125 data-ending-style:opacity-0 starting:opacity-0',
        className,
      )}
      {...props}
    />
  );
}

/** Where the popup sits: `dock` at the bottom of `layer` or else the screen, `inline` in `container` with no backdrop. */
export type DialogPlacement =
  | { type: 'center' }
  | { type: 'scroll-outside' }
  | { type: 'dock'; layer: HTMLElement | null }
  | { type: 'inline'; container: HTMLElement };

const viewportPlacementClass = {
  center: 'grid place-items-center overflow-hidden',
  'scroll-outside': 'flex flex-col items-center overflow-y-auto overscroll-none p-4 max-sm:p-0',
  dock: 'grid items-end justify-items-center overflow-hidden p-4',
};

const popupPlacementClass = {
  center: tw('max-h-[calc(100%-2rem)] overflow-y-auto sm:motion-safe:data-ending-style:scale-95 sm:motion-safe:starting:scale-95'),
  'scroll-outside': tw('my-auto sm:motion-safe:data-ending-style:scale-95 sm:motion-safe:starting:scale-95'),
  dock: tw(
    'shadow-floating ease-drawer max-h-[calc(100%-2rem)] overflow-y-auto duration-300 motion-safe:data-ending-style:translate-y-full motion-safe:starting:translate-y-full',
  ),
  inline: tw('mt-4 overflow-y-clip sm:motion-safe:data-ending-style:scale-95 sm:motion-safe:starting:scale-95'),
};

export function DialogContent({
  className,
  children,
  placement = { type: 'center' },
  viewportClassName,
  ...props
}: DialogPrimitive.Popup.Props & {
  placement?: DialogPlacement;
  viewportClassName?: string;
}) {
  const { type } = placement;
  const layer = placement.type === 'dock' ? placement.layer : null;
  const container = placement.type === 'inline' ? placement.container : undefined;
  const fullScreenOnPhone = type === 'center' || type === 'scroll-outside';

  return (
    <DialogPortal container={container ?? layer ?? undefined}>
      {type !== 'inline' && <DialogOverlay className={cn(layer && 'absolute', type !== 'dock' && phoneMotionClass)} />}
      <DialogPrimitive.Viewport
        ref={fullScreenOnPhone ? followVisualViewport : undefined}
        data-slot="dialog-viewport"
        className={cn(
          type !== 'inline' && ['inset-0 z-115 in-[.sheeter-open]:z-125', layer ? 'absolute' : 'fixed', viewportPlacementClass[type]],
          viewportClassName,
        )}
      >
        <DialogPrimitive.Popup
          data-slot="dialog-content"
          data-dock={type === 'dock' || undefined}
          className={cn(
            'bg-background relative mx-auto grid w-[95vw] max-w-full grid-cols-1 gap-4 overflow-x-clip overscroll-none rounded-lg p-4 shadow-lg focus-visible:outline-hidden',
            // `starting:` runs the enter: an overlay that mounts open gets no `data-starting-style` from Base UI.
            'transition-[opacity,translate,scale] duration-200 ease-out data-ending-style:opacity-0 starting:opacity-0',
            popupPlacementClass[type],
            fullScreenOnPhone && [phoneScreenClass, phoneMotionClass, phoneRiseClass],
            className,
          )}
          {...props}
        >
          {children}
        </DialogPrimitive.Popup>
      </DialogPrimitive.Viewport>
    </DialogPortal>
  );
}

export interface HeaderBarProps extends Omit<ComponentProps<'div'>, 'ref'> {
  sticky?: boolean;
  /** On by default; a bottom drawer never shows it. */
  closeButton?: boolean;
}

export function HeaderClose({ className }: { className?: string }) {
  return <DialogPrimitive.Close data-slot="dialog-close" render={<CloseButton />} className={cn('-my-1 ml-auto shrink-0', className)} />;
}

/** What the headers of a dialog, a sheet and a drawer share. */
export function HeaderBar({
  className,
  sticky,
  closeButton = true,
  closeClassName,
  children,
  ...props
}: HeaderBarProps & { closeClassName?: string }) {
  const ref = useStuck(!!sticky);

  return (
    <div
      ref={ref}
      className={cn(
        'relative flex shrink-0 items-center gap-2',
        sticky && 'data-stuck:border-border sticky top-0 z-10 border-b border-transparent transition-colors',
        className,
      )}
      {...props}
    >
      {children}
      {closeButton && <HeaderClose className={closeClassName} />}
    </div>
  );
}

export function DialogHeader({ className, sticky, ...props }: HeaderBarProps) {
  return (
    <HeaderBar
      data-slot="dialog-header"
      sticky={sticky}
      className={cn(
        'text-left',
        sticky && [
          'bg-background -mb-4 pb-4',
          // Covers the padding above the stuck bar: the +1px hides the sliver a fractional pixel ratio lets through.
          'data-stuck:before:bg-background before:absolute before:inset-0 before:-top-[calc(1rem+1px)] before:-z-1 max-sm:before:-top-[calc(1rem+1px+env(safe-area-inset-top))]',
        ],
        className,
      )}
      {...props}
    />
  );
}

export function DialogFooter({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="dialog-footer" className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)} {...props} />;
}

export function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return <DialogPrimitive.Title data-slot="dialog-title" className={cn('text-foreground font-semibold', className)} {...props} />;
}

export function DialogDescription({ className, ...props }: DialogPrimitive.Description.Props) {
  return <DialogPrimitive.Description data-slot="dialog-description" className={cn('text-muted-foreground text-sm', className)} {...props} />;
}
