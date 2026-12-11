// review status:unreviewed

import { useRouter } from '@tanstack/react-router';
import { createContext, type ReactNode, useContext, useRef } from 'react';

const ScrollResetContext = createContext<(() => void) | null>(null);

/** A sentinel that descendants scroll back to with `useScrollReset()`. */
export function ScrollReset({ children }: { children: ReactNode }) {
  const sentinelRef = useRef<HTMLDivElement>(null);

  const scrollToReset = () => {
    const rect = sentinelRef.current?.getBoundingClientRect();
    if (rect && rect.top < 0) window.scrollTo({ top: Math.floor(window.scrollY + rect.top), behavior: 'instant' });
  };

  return (
    <ScrollResetContext.Provider value={scrollToReset}>
      {/* One element for a parent's flex gap to space, with the sentinel inside it */}
      <div className="min-h-svh">
        <div ref={sentinelRef} className="h-0" aria-hidden />
        {children}
      </div>
    </ScrollResetContext.Provider>
  );
}

export const useScrollReset = () => useContext(ScrollResetContext) ?? (() => {});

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
