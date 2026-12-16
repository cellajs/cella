// review:reviewed by:flipvanhaaren (2026-12-12, 056c2781)

import { useCallback } from 'react';

/** Keeps `data-stuck` on a pinned element; `offsetTop` ignores an overlay's entrance transform. */
export function useStuck(enabled: boolean) {
  // The React Compiler skips a hook that calls no hook: without `useCallback` the ref attaches on every render.
  return useCallback(
    (element: HTMLElement | null) => {
      if (!enabled || !element) return;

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
      const onResize = () => {
        remeasure = true;
        update();
      };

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
