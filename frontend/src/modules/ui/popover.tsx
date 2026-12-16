// review:reviewed by:flipvanhaaren (2026-12-16, c22a87e7)

import { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import { useRef, useState } from 'react';
import { useEventListener } from '~/hooks/use-event-listener';
import { cn } from '~/utils/cn';

/** A popup's place beside its trigger, and the layer it shows in. */
export interface PositionedContentProps
  extends Pick<PopoverPrimitive.Positioner.Props, 'side' | 'align' | 'sideOffset' | 'alignOffset' | 'anchor' | 'collisionPadding'> {
  /** `@blocknote/shadcn` passes its portal element here, behind a cast no type check sees. */
  container?: PopoverPrimitive.Portal.Props['container'];
  /** The positioner owns the stacking layer: z-index goes here. */
  positionerClassName?: string;
}

/** Px between a control and its popup: 4 for the focus ring, 4 clear. */
export const popupSideOffset = 8;

export function Popover<Payload = unknown>({ actionsRef, onOpenChange, ...props }: PopoverPrimitive.Root.Props<Payload>) {
  const ownActionsRef = useRef<PopoverPrimitive.Root.Actions>(null);
  const actions = actionsRef ?? ownActionsRef;
  const [openedByHover, setOpenedByHover] = useState(false);

  // Focus is elsewhere: a sheet or dialog around the popover would take this Escape for itself
  useEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      actions.current?.close();
    },
    { enabled: openedByHover, capture: true },
  );

  return (
    <PopoverPrimitive.Root
      data-slot="popover"
      actionsRef={actions}
      onOpenChange={(open, eventDetails) => {
        setOpenedByHover(open && eventDetails.reason === 'trigger-hover');
        onOpenChange?.(open, eventDetails);
      }}
      {...props}
    />
  );
}

export function PopoverTrigger<Payload = unknown>({ ...props }: PopoverPrimitive.Trigger.Props<Payload>) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" data-open-on-hover={props.openOnHover || undefined} {...props} />;
}

export function PopoverContent({
  className,
  align = 'center',
  sideOffset = popupSideOffset,
  side,
  alignOffset,
  anchor,
  collisionPadding,
  container,
  positionerClassName,
  ...props
}: PopoverPrimitive.Popup.Props & PositionedContentProps) {
  return (
    <PopoverPrimitive.Portal container={container}>
      <PopoverPrimitive.Positioner
        {...{ side, sideOffset, align, alignOffset, anchor, collisionPadding }}
        className={cn('z-200', positionerClassName)}
      >
        <PopoverPrimitive.Popup
          data-slot="popover-content"
          className={cn('popup-motion bg-popover text-popover-foreground rounded-md border p-4 shadow-md outline-hidden', className)}
          {...props}
        />
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}
