// review:reviewed by:flipvanhaaren (2026-12-12, 056c2781)

import { useCallback } from 'react';

/** `offsetTop` follows the sticky offset but no transform: an overlay's entrance zoom never sets `data-stuck`. */
export function useStuck(enabled: boolean) {
  // The compiler skips a hook that calls no other: without useCallback the ref would attach again on every render
  return useCallback(
    (element: HTMLElement | null) => {
      if (!enabled || !element) return;

      // Unpinned for one layout, the element reports its place in the flow at any scroll position
      const measureRest = () => {
        element.style.position = 'relative';
        const top = element.offsetTop;
        element.style.position = '';
        return top;
      };

      let restTop = measureRest();
      let remeasure = false;
      let frame = 0;
      const update = () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          if (remeasure) restTop = measureRest();
          remeasure = false;
          element.toggleAttribute('data-stuck', element.offsetTop > restTop);
        });
      };
      // A resize can cross a breakpoint that changes the root font size, and with it the padding above the element
      const onResize = () => {
        remeasure = true;
        update();
      };

      // Scroll events do not bubble; a capture listener on the window hears the overlay's scroller and the page alike
      window.addEventListener('scroll', update, { capture: true, passive: true });
      window.addEventListener('resize', onResize);
      return () => {
        cancelAnimationFrame(frame);
        window.removeEventListener('scroll', update, { capture: true });
        window.removeEventListener('resize', onResize);
      };
    },
    [enabled],
  );
}
