// review:reviewed by:flipvanhaaren (2026-12-16, d362c39d)

import { autoScrollForElements } from '@atlaskit/pragmatic-drag-and-drop-auto-scroll/element';
import { ScrollArea as ScrollAreaPrimitive } from '@base-ui/react/scroll-area';
import { type RefObject, useEffect, useRef } from 'react';
import { cn } from '~/utils/cn';

interface ScrollAreaProps extends ScrollAreaPrimitive.Root.Props {
  viewportRef?: RefObject<HTMLDivElement | null>;
  viewportClassName?: string;
  /** The axis of the one scrollbar it draws. */
  scrollbar?: 'vertical' | 'horizontal';
  autoScrollOnDrag?: boolean | 'vertical' | 'horizontal';
  disableTrackClick?: boolean;
  /** Takes the viewport out of the tab order: only for content whose own tab stops scroll it. */
  disableViewportTabStop?: boolean;
}

export function ScrollArea({
  className,
  children,
  id,
  viewportRef: externalViewportRef,
  viewportClassName,
  scrollbar = 'vertical',
  autoScrollOnDrag,
  disableTrackClick,
  disableViewportTabStop,
  ...props
}: ScrollAreaProps) {
  const internalViewportRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = externalViewportRef ?? internalViewportRef;

  useEffect(() => {
    if (!autoScrollOnDrag || !viewportRef.current) return;
    const axis = typeof autoScrollOnDrag === 'string' ? autoScrollOnDrag : undefined;
    return autoScrollForElements({ element: viewportRef.current, ...(axis && { getAllowedAxis: () => axis }) });
  }, [autoScrollOnDrag, viewportRef]);

  // Base UI hears no resize when a row grows only sideways: a scroll event makes it measure the overflow again
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    let lastWidth = viewport.scrollWidth;
    let frame = 0;
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (viewport.scrollWidth === lastWidth) return;
        lastWidth = viewport.scrollWidth;
        viewport.dispatchEvent(new Event('scroll'));
      });
    });
    observer.observe(viewport, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [viewportRef]);

  return (
    <ScrollAreaPrimitive.Root data-slot="scroll-area" className={cn('relative', className)} {...props}>
      <ScrollAreaPrimitive.Viewport
        data-slot="scroll-area-viewport"
        id={id ? `${id}-viewport` : undefined}
        ref={viewportRef}
        // A spread: an undefined `tabIndex` would replace the one Base UI gives a viewport that scrolls
        {...(disableViewportTabStop && { tabIndex: -1 })}
        // A grid row grows with its content and fills a taller frame: a sticky header holds, and `h-full` still resolves
        className={cn('focus-effect focus-inset grid size-full touch-manipulation grid-cols-[100%] rounded-[inherit]', viewportClassName)}
      >
        <ScrollAreaPrimitive.Content className="flex flex-col" style={{ minWidth: 0 }}>
          {children}
        </ScrollAreaPrimitive.Content>
      </ScrollAreaPrimitive.Viewport>
      <ScrollBar orientation={scrollbar} disableTrackClick={disableTrackClick} />
      <ScrollAreaPrimitive.Corner />
    </ScrollAreaPrimitive.Root>
  );
}

function ScrollBar({
  className,
  orientation = 'vertical',
  disableTrackClick,
  ...props
}: ScrollAreaPrimitive.Scrollbar.Props & { disableTrackClick?: boolean }) {
  return (
    <ScrollAreaPrimitive.Scrollbar
      data-slot="scroll-area-scrollbar"
      orientation={orientation}
      className={cn(
        'z-20 flex p-px transition-colors select-none data-horizontal:h-2.5 data-horizontal:flex-col data-horizontal:border-t data-horizontal:border-t-transparent data-vertical:h-full data-vertical:w-2.5 data-vertical:border-l data-vertical:border-l-transparent',
        disableTrackClick && 'pointer-events-none *:pointer-events-auto',
        className,
      )}
      {...props}
    >
      <ScrollAreaPrimitive.Thumb data-slot="scroll-area-thumb" className="bg-border relative flex-1 rounded-full" />
    </ScrollAreaPrimitive.Scrollbar>
  );
}
