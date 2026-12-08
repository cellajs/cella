import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { XIcon } from 'lucide-react';
import { type ComponentProps, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useStuck } from '~/hooks/use-stuck';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';
import { tw } from '~/utils/tw';

// Below `sm` a dialog with neither a dock nor a container fills the screen above the keyboard
const phoneScreenClass = tw(
  'max-sm:m-0 max-sm:h-(--visual-viewport-height,100dvh) max-sm:max-h-none max-sm:w-full max-sm:content-start max-sm:self-start max-sm:overflow-y-auto max-sm:rounded-none max-sm:border-0 max-sm:pt-[calc(1rem+env(safe-area-inset-top))] max-sm:shadow-none max-sm:ring-0',
);

const phoneMotionClass = tw('max-sm:duration-350 max-sm:data-ending-style:duration-250');

// A caller's inline `--phone-rise` overrides the 144px default
const phoneRiseClass = tw(
  'max-sm:[--phone-rise:144px] max-sm:motion-safe:data-ending-style:translate-y-(--phone-rise) max-sm:motion-safe:starting:translate-y-(--phone-rise)',
);

/** Ends a full screen dialog at the keyboard; set on the dialog, not `:root`, the height restyles only its subtree. */
function VisualViewportHeight() {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const viewport = window.visualViewport;
    const popup = ref.current?.closest<HTMLElement>('[data-slot="dialog-content"]');
    if (!viewport || !popup) return;

    const update = () => popup.style.setProperty('--visual-viewport-height', `${viewport.height}px`);
    update();
    viewport.addEventListener('resize', update);
    return () => viewport.removeEventListener('resize', update);
  }, []);

  return <span ref={ref} hidden />;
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

export function DialogContent({
  className,
  children,
  container,
  layer,
  outsideScroll,
  viewportClassName,
  dock,
  ...props
}: DialogPrimitive.Popup.Props & {
  container?: HTMLElement | null;
  /** A positioned element the backdrop and viewport cover in place of the screen. */
  layer?: HTMLElement | null;
  /** Scroll tall content inside the popup by default, or outside through the viewport. */
  outsideScroll?: boolean;
  viewportClassName?: string;
  dock?: 'bottom';
}) {
  return (
    <DialogPortal container={container || layer || undefined}>
      {!container && <DialogOverlay className={cn(layer && 'absolute', !dock && phoneMotionClass)} />}
      <DialogPrimitive.Viewport
        data-slot="dialog-viewport"
        className={cn(
          !container && [
            'inset-0 z-115 in-[.sheeter-open]:z-125',
            layer ? 'absolute' : 'fixed',
            dock
              ? 'grid items-end justify-items-center overflow-hidden p-4'
              : outsideScroll
                ? 'flex flex-col items-center overflow-y-auto overscroll-none p-4 max-sm:p-0'
                : 'grid place-items-center overflow-hidden',
          ],
          viewportClassName,
        )}
      >
        <DialogPrimitive.Popup
          data-slot="dialog-content"
          data-dock={dock}
          className={cn(
            'bg-background relative mx-auto grid w-[95vw] max-w-full grid-cols-1 gap-4 overflow-x-clip overscroll-none rounded-lg p-4 shadow-lg focus-visible:outline-hidden',
            // A transition: a close during the enter reverses from where the dialog is.
            // The dialoger mounts each dialog open, without `data-starting-style`: `starting:` runs the enter.
            'transition-[opacity,translate,scale] duration-200 ease-out data-ending-style:opacity-0 starting:opacity-0',
            dock
              ? 'shadow-floating ease-drawer duration-300 motion-safe:data-ending-style:translate-y-full motion-safe:starting:translate-y-full'
              : 'sm:motion-safe:data-ending-style:scale-95 sm:motion-safe:starting:scale-95',
            // A container owns the scroll: the popup only clips
            container ? 'mt-4 overflow-y-clip' : outsideScroll ? 'my-auto' : 'max-h-[calc(100%-2rem)] overflow-y-auto',
            !dock && !container && [phoneScreenClass, phoneMotionClass, phoneRiseClass],
            className,
          )}
          {...props}
        >
          <VisualViewportHeight />
          {children}
        </DialogPrimitive.Popup>
      </DialogPrimitive.Viewport>
    </DialogPortal>
  );
}

export interface HeaderBarProps extends Omit<ComponentProps<'div'>, 'ref'> {
  /** Only this bar sticks: a description renders after it and scrolls away with the content. */
  sticky?: boolean;
  closeButton?: boolean;
}

/** One row: the title, anything placed after it and a close button. */
export function DialogHeader({ className, sticky, closeButton = true, children, ...props }: HeaderBarProps) {
  const ref = useRef<HTMLDivElement>(null);
  useStuck(ref, !!sticky);

  return (
    <div
      ref={ref}
      data-slot="dialog-header"
      className={cn(
        'relative flex shrink-0 items-center gap-2 text-left',
        // The 1rem shadows cover the scroller's padding and the popup's gap, never a description below the gap
        sticky && [
          'bg-background stuck-edge sticky top-0 z-10 shadow-[0_-1rem_var(--background),0_1rem_var(--background)]',
          'after:-inset-x-4 after:-bottom-4',
        ],
        className,
      )}
      {...props}
    >
      {children}
      {closeButton && <HeaderClose />}
    </div>
  );
}

export function HeaderClose() {
  const { t } = useTranslation();

  return (
    <DialogPrimitive.Close data-slot="dialog-close" render={<Button variant="ghost" size="icon-xs" />} className="-my-1 ml-auto shrink-0">
      <XIcon className="size-4" />
      <span className="sr-only">{t('c:close')}</span>
    </DialogPrimitive.Close>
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
