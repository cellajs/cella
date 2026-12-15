// review:unreviewed

import { useRouter } from '@tanstack/react-router';
import { createContext, type ReactNode, use, useRef } from 'react';
import { getScrollParent, scrollTopOf, viewportTopOf } from '~/utils/scroll-parent';

const ScrollResetContext = createContext<(() => void) | null>(null);

/** Scrolls the sentinel's scroller back to the sentinel once the sentinel has passed the scroller's top. */
export function scrollBackTo(sentinel: HTMLElement) {
  const scroller = getScrollParent(sentinel);
  const passed = viewportTopOf(scroller) - sentinel.getBoundingClientRect().top;
  if (passed > 0) scroller.scrollTo({ top: Math.floor(scrollTopOf(scroller) - passed), behavior: 'instant' });
}

/** A sentinel that descendants scroll back to with `useScrollReset()`. */
export function ScrollReset({ children }: { children: ReactNode }) {
  const sentinelRef = useRef<HTMLDivElement>(null);

  const scrollToReset = () => {
    if (sentinelRef.current) scrollBackTo(sentinelRef.current);
  };

  return (
    <ScrollResetContext value={scrollToReset}>
      {/* One element for a parent's flex gap to space, with the sentinel inside it */}
      <div className="min-h-svh">
        <div ref={sentinelRef} className="h-0" aria-hidden />
        {children}
      </div>
    </ScrollResetContext>
  );
}

export const useScrollReset = () => use(ScrollResetContext) ?? (() => {});

/** Scrolls to the sentinel after the new route renders: the router saves the old page's scroll at load start. */
export function useScrollResetOnNavigate() {
  const scrollToReset = useScrollReset();
  const router = useRouter();

  return () => {
    // The link navigates within this click: a load that starts before the click ends is its own
    let key: string | undefined;
    const stopWatching = router.subscribe('onBeforeLoad', ({ toLocation }) => {
      key = toLocation.state.__TSR_key;
    });
    queueMicrotask(() => {
      stopWatching();
      if (!key) return;
      const stopWaiting = router.subscribe('onRendered', ({ toLocation }) => {
        stopWaiting();
        // Skips a navigation that overtook this one: a history back restores its own scroll position
        if (toLocation.state.__TSR_key === key) scrollToReset();
      });
    });
  };
}
