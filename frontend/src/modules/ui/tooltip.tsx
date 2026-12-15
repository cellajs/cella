// review:unreviewed

import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip';
import type { PositionedContentProps } from '~/modules/ui/popover';
import { useCloseOnEscape } from '~/modules/ui/use-close-on-escape';
import { cn } from '~/utils/cn';

/** Hover time before a tooltip opens (ms). */
export const tooltipDelay = 300;
/** Within this time after a tooltip closes, the next one opens without delay (ms). */
export const tooltipTimeout = 400;

export function TooltipProvider({ delay = tooltipDelay, timeout = tooltipTimeout, ...props }: TooltipPrimitive.Provider.Props) {
  return <TooltipPrimitive.Provider data-slot="tooltip-provider" delay={delay} timeout={timeout} {...props} />;
}

/** Not hoverable by default: a label kept open under the pointer covers what the pointer moves on to. */
export function Tooltip({ open, defaultOpen, onOpenChange, disableHoverablePopup = true, ...props }: TooltipPrimitive.Root.Props) {
  const openState = useCloseOnEscape({ open, defaultOpen, onOpenChange });

  return <TooltipPrimitive.Root data-slot="tooltip" disableHoverablePopup={disableHoverablePopup} {...openState} {...props} />;
}

export function TooltipTrigger({ ...props }: TooltipPrimitive.Trigger.Props) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
}

export function TooltipContent({
  className,
  sideOffset = 0,
  side,
  align,
  anchor,
  hideWhenDetached,
  container,
  ...props
}: TooltipPrimitive.Popup.Props &
  Pick<TooltipPrimitive.Positioner.Props, 'side' | 'align' | 'sideOffset' | 'anchor'> &
  Pick<PositionedContentProps, 'container'> & {
    /** Hides the tooltip while its trigger is scrolled out of view. */
    hideWhenDetached?: boolean;
  }) {
  return (
    <TooltipPrimitive.Portal container={container}>
      <TooltipPrimitive.Positioner {...{ side, sideOffset, align, anchor }} className={cn('z-200', hideWhenDetached && 'data-anchor-hidden:hidden')}>
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          className={cn(
            'popup-motion',
            'bg-muted-foreground text-primary-foreground w-max max-w-xs rounded-md px-3 py-1.5 text-xs text-balance max-sm:hidden',
            className,
          )}
          {...props}
        />
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
}
