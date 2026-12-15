// review:reviewed by:flipvanhaaren (2026-12-12, 0e8d8a25)

import { useState } from 'react';

/** Returns a callback ref to follow an element that mounts late or remounts. */
export const useMeasure = <T extends Element = Element>() => {
  const [bounds, setBounds] = useState({ width: 0, height: 0 });

  const ref = (node: T | null) => {
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      const [box] = entry.borderBoxSize;
      setBounds({ width: box.inlineSize, height: box.blockSize });
    });
    observer.observe(node);
    return () => observer.disconnect();
  };

  return { ref, bounds };
};
