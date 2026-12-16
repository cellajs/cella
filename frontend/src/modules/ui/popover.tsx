// review:unreviewed

import { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import { cn } from '~/utils/cn';

export interface PositionedContentProps {
  /** `@blocknote/shadcn` passes its portal element here, behind a cast no type check sees. */
  container?: PopoverPrimitive.Portal.Props['container'];
  /** The positioner owns the stacking layer: z-index goes here. */
  positionerClassName?: string;
}

/** Px between a control and its popup: 4 for the focus ring, 4 clear. */
export const popupSideOffset = 8;

export function Popover<Payload = unknown>({ ...props }: PopoverPrimitive.Root.Props<Payload>) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />;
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
}: PopoverPrimitive.Popup.Props &
  Pick<PopoverPrimitive.Positioner.Props, 'side' | 'align' | 'sideOffset' | 'alignOffset' | 'anchor' | 'collisionPadding'> &
  PositionedContentProps) {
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
