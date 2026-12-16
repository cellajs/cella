// review:reviewed by:flipvanhaaren (2026-12-16, e8f4e68c)

import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip';
import type { PositionedContentProps } from '~/modules/ui/popover';
import { useCloseOnEscape } from '~/modules/ui/use-close-on-escape';
import { cn } from '~/utils/cn';

export const tooltipDelayMs = 300;
/** A tooltip that follows a close within this time opens at once. */
export const tooltipTimeoutMs = 400;

export function TooltipProvider({ delay = tooltipDelayMs, timeout = tooltipTimeoutMs, ...props }: TooltipPrimitive.Provider.Props) {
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
