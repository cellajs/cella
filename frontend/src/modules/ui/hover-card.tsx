// review:reviewed by:flipvanhaaren (2026-12-16, 7505bd46)

import { PreviewCard as PreviewCardPrimitive } from '@base-ui/react/preview-card';
import type { PositionedContentProps } from '~/modules/ui/popover';
import { useCloseOnEscape } from '~/modules/ui/use-close-on-escape';
import { cn } from '~/utils/cn';

export function HoverCard({ open, defaultOpen, onOpenChange, ...props }: PreviewCardPrimitive.Root.Props) {
  const openState = useCloseOnEscape({ open, defaultOpen, onOpenChange });

  return <PreviewCardPrimitive.Root data-slot="hover-card" {...openState} {...props} />;
}

export function HoverCardTrigger({ ...props }: PreviewCardPrimitive.Trigger.Props) {
  return <PreviewCardPrimitive.Trigger data-slot="hover-card-trigger" {...props} />;
}

export function HoverCardContent({
  className,
  side = 'bottom',
  sideOffset = 4,
  align = 'center',
  alignOffset = 4,
  anchor,
  collisionPadding,
  container,
  positionerClassName,
  ...props
}: PreviewCardPrimitive.Popup.Props & PositionedContentProps) {
  return (
    <PreviewCardPrimitive.Portal data-slot="hover-card-portal" container={container}>
      <PreviewCardPrimitive.Positioner
        {...{ side, sideOffset, align, alignOffset, anchor, collisionPadding }}
        className={cn('isolate z-200', positionerClassName)}
      >
        <PreviewCardPrimitive.Popup
          data-slot="hover-card-content"
          className={cn('popup-motion', 'bg-popover text-popover-foreground w-64 rounded-md border p-4 text-sm shadow-md outline-hidden', className)}
          {...props}
        />
      </PreviewCardPrimitive.Positioner>
    </PreviewCardPrimitive.Portal>
  );
}
