// review:unreviewed

import { type ReactNode, type Ref, type TouchEvent, useRef } from 'react';
import type { IconComponent } from '~/modules/common/icons/types';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

const tapSlopPx = 12;

/** Matches the `duration-300` of the label's wrapper and text below. */
export const labelCollapseMs = 300;

export interface FloatingNavItem {
  id: string;
  icon: IconComponent;
  onClick: () => void;
  ariaLabel: string;
  /** Defaults to true. */
  visible?: boolean;
  direction?: 'left' | 'right';
  /** Shown while `labelVisible`, widening the circle into a pill. */
  label?: string;
  labelVisible?: boolean;
  /** Drawn over the button's edge. */
  statusBadge?: ReactNode;
}

interface FloatingNavButtonProps extends Omit<FloatingNavItem, 'visible'> {
  variant?: 'default' | 'secondary';
  className?: string;
  /** Hidden by scroll. Focus shows the button again: the keyboard reaches the action only through the button. */
  concealed?: boolean;
  tabIndex?: number;
  ref?: Ref<HTMLButtonElement>;
}

export function FloatingNavButton({
  id,
  icon: Icon,
  onClick,
  ariaLabel,
  className,
  concealed,
  tabIndex,
  direction = 'right',
  label,
  labelVisible,
  variant = 'secondary',
  ref,
  statusBadge,
}: FloatingNavButtonProps) {
  // Taps run on touchend: the browser drops the click of a tap that interrupts a momentum scroll.
  // preventDefault stops the synthesized click, which would hit an overlay `onClick` just mounted and dismiss it.
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const handleTouchStart = (event: TouchEvent<HTMLButtonElement>) => {
    const touch = event.touches.length === 1 ? event.touches[0] : null;
    touchStartRef.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
  };

  const handleTouchCancel = () => {
    touchStartRef.current = null;
  };

  const handleTouchEnd = (event: TouchEvent<HTMLButtonElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    const touch = event.changedTouches[0];
    if (!start || !touch) return;
    if (Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > tapSlopPx) return;
    // Not cancelable means the browser consumed the gesture as a scroll and suppresses the click itself
    if (event.cancelable) event.preventDefault();
    onClick();
  };

  return (
    <Button
      ref={ref}
      id={id}
      tabIndex={tabIndex}
      size="icon"
      data-direction={direction}
      variant={variant}
      press={false}
      onClick={onClick}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
      className={cn(
        'fixed bottom-[calc(1rem+var(--bottom-inset))] z-105 rounded-full transition-[translate,scale,opacity] duration-300 ease-in-out select-none [-webkit-touch-callout:none] active:scale-95 data-[direction=left]:left-4 data-[direction=right]:right-4',
        // The base button's transparent border would leave a 1px band between the ring and the fill
        'shadow-floating border-0',
        // The base hover's 80% fill shows the content scrolling under the button: thinned against the background it stays opaque
        variant === 'default'
          ? 'hover:bg-[color-mix(in_oklab,var(--primary)_80%,var(--background))]'
          : 'hover:bg-[color-mix(in_oklab,var(--muted)_80%,var(--background))]',
        // pl-4 centers the size-6 icon in the size-14 circle while the label is folded
        label ? 'h-14 w-auto min-w-14 justify-start gap-0 pl-4' : 'size-14',
        'chrome-hidden:pointer-events-none chrome-hidden:translate-y-16 chrome-hidden:scale-50 chrome-hidden:opacity-0',
        concealed &&
          'pointer-events-none translate-y-16 scale-50 opacity-0 focus-visible:pointer-events-auto focus-visible:translate-y-0 focus-visible:scale-100 focus-visible:opacity-100',
        className,
      )}
      aria-label={ariaLabel}
    >
      <Icon className="size-6" />
      {label && (
        <span
          className={cn(
            'grid grid-cols-[0fr] transition-[grid-template-columns] duration-300 ease-in-out motion-reduce:transition-none',
            labelVisible && 'grid-cols-[1fr] delay-150',
          )}
        >
          <span className="overflow-hidden">
            <span
              className={cn(
                'block -translate-x-2 pr-4 pl-2 text-base font-medium opacity-0 transition-[opacity,translate] duration-300 ease-in-out motion-reduce:transition-none',
                labelVisible && 'translate-x-0 opacity-100 delay-150',
              )}
            >
              {label}
            </span>
          </span>
        </span>
      )}
      {statusBadge}
    </Button>
  );
}
