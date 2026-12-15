// review:unreviewed

import { useState } from 'react';

/** The "+N" button's width: the `w-9` of `MoreChipsButton`. */
const moreWidth = 36;

/** Counts the chips in the row `rowRef` attaches to that fit on one line, at least one, and hides the rest behind "+N". */
export function useFittingChips(chipKeys: string[], isCollapsed = true) {
  const [fitting, setFitting] = useState(Number.POSITIVE_INFINITY);
  const keys = chipKeys.join();

  // Reading `keys` gives the ref a new identity per chip set, which measures the row again
  const rowRef = (row: HTMLElement | null) => {
    if (!row || !keys) return;

    const measure = () => {
      const gap = Number.parseFloat(getComputedStyle(row).columnGap) || 0;
      const widths = [...row.querySelectorAll<HTMLElement>('[data-slot="chip"]')].map((chip) => chip.offsetWidth);
      let used = 0;
      let count = 0;
      for (const [index, width] of widths.entries()) {
        const moreRoom = index < widths.length - 1 ? gap + moreWidth : 0;
        if (used + width + moreRoom > row.clientWidth) break;
        used += width + gap;
        count += 1;
      }
      setFitting(Math.max(count, 1));
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  };

  return {
    rowRef,
    moreCount: isCollapsed ? Math.max(chipKeys.length - fitting, 0) : 0,
    hiddenClass: (index: number) => isCollapsed && index >= fitting && 'invisible absolute',
  };
}
