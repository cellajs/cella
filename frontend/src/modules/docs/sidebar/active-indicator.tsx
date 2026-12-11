// review status:unreviewed

import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { IndicatorBar } from '~/modules/common/spy-nav-item';

// Mirrors the row height `sidebarLeafClass` sets per screen; rem scales with the root font size
const rowHeightClass = '[--leaf-row:2rem] no-focus-ring:[--leaf-row:2.25rem]';
const height = '1rem';
// Centred on a row, below the list's `py-1`
const barTop = 'calc(0.25rem + (var(--leaf-row) - 1rem) / 2)';

interface ActiveIndicatorProps {
  /** Negative hides the bar. */
  activeIndex: number;
  /** Shared by sibling lists, so the bar animates between them. */
  layoutId: string;
}

/** Assumes a `relative` list with `py-1` whose rows are `sidebarLeafClass` and stack with no gap. */
export function ActiveIndicator({ activeIndex, layoutId }: ActiveIndicatorProps) {
  // Below md the bar moves by a CSS transform, without motion's shared layout
  const isMobile = useBreakpointBelow('md', false);
  if (activeIndex < 0) return null;
  const rowOffset = `${activeIndex} * var(--leaf-row)`;
  // A transform transition runs on the compositor; a `top` transition relayouts every frame
  const style = isMobile ? { top: barTop, height, transform: `translateY(calc(${rowOffset}))` } : { top: `calc(${barTop} + ${rowOffset})`, height };

  return (
    <IndicatorBar
      layoutId={layoutId}
      animate={!isMobile}
      className={isMobile ? `${rowHeightClass} transition-transform duration-200` : rowHeightClass}
      style={style}
    />
  );
}
