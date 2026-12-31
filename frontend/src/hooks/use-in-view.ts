// review:reviewed by:flipvanhaaren (2026-12-12, ef83c978)

import { useState } from 'react';

interface UseInViewOptions {
  /** Latches `inView` at the first intersection. */
  once?: boolean;
  threshold?: number;
  /** Grows the viewport, as in CSS `margin`: `600px 0px` is in view 600 px early. */
  rootMargin?: string;
}

/** Returns a callback ref to follow an element that mounts late or remounts. */
export function useInView({ once, threshold = 0, rootMargin }: UseInViewOptions = {}) {
  const [inView, setInView] = useState(false);

  const ref = (node: Element | null) => {
    if (!node) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        if (entry.isIntersecting) {
          setInView(true);
          if (once) observer.disconnect();
        } else if (!once) {
          setInView(false);
        }
      },
      { threshold, rootMargin },
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
      if (!once) setInView(false);
    };
  };

  return { ref, inView };
}
