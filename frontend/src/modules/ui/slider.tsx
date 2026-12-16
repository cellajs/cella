// review:reviewed by:flipvanhaaren (2026-12-16, 0b40e05b)

import { Slider as SliderPrimitive } from '@base-ui/react/slider';
import { cn } from '~/utils/cn';

interface SliderProps extends SliderPrimitive.Root.Props {
  /** The accessible name and value text go here: assistive technology reads the thumb. */
  thumbProps?: SliderPrimitive.Thumb.Props;
}

export function Slider({ className, defaultValue, value, min = 0, max = 100, thumbProps, ...props }: SliderProps) {
  const thumbCount = [value ?? defaultValue ?? min].flat().length;

  return (
    <SliderPrimitive.Root
      data-slot="slider"
      {...{ defaultValue, value, min, max }}
      className={cn(
        'relative flex w-full touch-none items-center select-none data-disabled:opacity-50 data-vertical:h-full data-vertical:min-h-44 data-vertical:w-auto data-vertical:flex-col',
        className,
      )}
      {...props}
    >
      <SliderPrimitive.Control
        data-slot="slider-control"
        className="relative flex w-full grow items-center data-vertical:h-full data-vertical:w-auto data-vertical:flex-col"
      >
        <SliderPrimitive.Track
          data-slot="slider-track"
          className="bg-muted relative grow overflow-hidden rounded-full data-horizontal:h-1.5 data-horizontal:w-full data-vertical:h-full data-vertical:w-1.5"
        >
          <SliderPrimitive.Indicator data-slot="slider-range" className="bg-primary absolute data-horizontal:h-full data-vertical:w-full" />
        </SliderPrimitive.Track>
        {Array.from({ length: thumbCount }, (_, index) => (
          <SliderPrimitive.Thumb
            data-slot="slider-thumb"
            // biome-ignore lint/suspicious/noArrayIndexKey: slider thumbs are positional and never reordered.
            key={index}
            {...thumbProps}
            className={cn(
              'focus-within-effect border-primary hover:ring-ring/30 block size-4 shrink-0 rounded-full border bg-white shadow-sm transition-[color,box-shadow] hover:ring-4 data-disabled:pointer-events-none',
              thumbProps?.className,
            )}
          />
        ))}
      </SliderPrimitive.Control>
    </SliderPrimitive.Root>
  );
}
