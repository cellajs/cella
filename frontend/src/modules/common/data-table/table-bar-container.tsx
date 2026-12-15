// review:unreviewed

import { type ReactNode, useEffect, useEffectEvent, useRef } from 'react';
import { useScrollReset } from '~/modules/common/scroll-reset';
import { scrollToPinLine, useStackedPin } from '~/modules/common/sticky-box';
import { cn } from '~/utils/cn';

interface TableBarContainerProps {
  children: ReactNode;
  searchVars?: Record<string, unknown>;
  /** Pins the bar under the sticky stack, below the tab nav (z-80) */
  pinned?: boolean;
}

/** Scrolls back to the top when `searchVars` change. */
export function TableBarContainer({ children, searchVars, pinned = false }: TableBarContainerProps) {
  const scrollToReset = useScrollReset();
  const barRef = useRef<HTMLDivElement>(null);
  const pinStyle = useStackedPin(barRef, pinned);

  const serialized = searchVars ? JSON.stringify(searchVars) : undefined;
  // The vars the last reset ran for: StrictMode's simulated remount re-runs the effect with the same vars
  const resetForRef = useRef(serialized);

  const resetScroll = useEffectEvent(() => {
    scrollToReset();
    // The reset lands a step above a pinned bar's place, which would leave a gap under the stack.
    if (pinned && barRef.current) scrollToPinLine(barRef.current);
  });
  useEffect(() => {
    if (resetForRef.current === serialized) return;
    resetForRef.current = serialized;
    resetScroll();
  }, [serialized]);

  return (
    <div
      ref={barRef}
      style={pinStyle}
      className={cn(
        'group/table-bar flex items-center gap-2 py-2 max-sm:justify-between',
        // Covered content neither shows nor takes taps: the fill reaches the screen edges, where the body clips it.
        pinned && 'bg-background before:bg-background z-70 before:absolute before:-inset-x-[100vmax] before:inset-y-0 before:-z-10 before:border-b',
      )}
    >
      {children}
    </div>
  );
}
