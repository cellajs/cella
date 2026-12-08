import { type ReactNode, useEffect, useRef } from 'react';
import { useScrollReset } from '~/modules/common/scroll-reset';
import { scrollToPinLine, useStackedPin } from '~/modules/common/sticky-box';
import { cn } from '~/utils/cn';

interface TableBarContainerProps {
  children: ReactNode;
  className?: string;
  searchVars?: Record<string, unknown>;
  /** Pins the bar under the sticky stack, below the tab nav (z-80) */
  pinned?: boolean;
}

/** Scrolls back to the top when `searchVars` change. */
export function TableBarContainer({ children, className, searchVars, pinned = false }: TableBarContainerProps) {
  const scrollToReset = useScrollReset();
  const barRef = useRef<HTMLDivElement>(null);
  const pinStyle = useStackedPin(barRef, pinned);

  const serialized = searchVars ? JSON.stringify(searchVars) : undefined;
  // The vars the last reset ran for: StrictMode's simulated remount re-runs the effect with the same vars
  const resetForRef = useRef(serialized);

  useEffect(() => {
    if (resetForRef.current === serialized) return;
    resetForRef.current = serialized;
    scrollToReset();
    // The reset lands a step above a pinned bar's place, which would leave a gap under the stack.
    if (pinned && barRef.current) scrollToPinLine(barRef.current);
  }, [serialized]);

  return (
    <div
      ref={barRef}
      style={pinStyle}
      className={cn(
        'flex items-center gap-2 py-2 max-sm:justify-between',
        // Covered content neither shows nor takes taps: the fill reaches the screen edges, where the body clips it.
        pinned && 'bg-background before:bg-background z-70 before:absolute before:-inset-x-[100vmax] before:inset-y-0 before:-z-10 before:border-b',
        className,
      )}
    >
      {children}
    </div>
  );
}
