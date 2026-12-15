// review:unreviewed

import { type RefObject, useLayoutEffect } from 'react';
import { stackOffset, stackOffsetCss } from '~/modules/common/sticky-box';
import { getScrollParent } from '~/utils/scroll-parent';

/**
 * Pins the header of a window-scrolled grid only: fixed cells measure from the viewport, not a sheet or dialog.
 * Fixed cells, not `position: sticky`: the grid scrolls sideways in its own box, which a sticky header would stick inside.
 */
export function useStickyHeader(gridRef: RefObject<HTMLDivElement | null>, headerRowHeight: number, enabled: boolean) {
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!enabled || !grid || getScrollParent(grid) !== window) return;

    // Separate rAF IDs so different concerns don't cancel each other
    let scrollRafId = 0;
    let hScrollRafId = 0;
    let resizeRafId = 0;
    let resizeSettleTimer = 0;
    let isSticky = false;
    // Grid bounds at the last horizontal sync; while they hold, vertical scrolling skips the per-cell writes.
    let syncedLeft = Number.NaN;
    let syncedRight = Number.NaN;
    let headerCells: HTMLElement[] = [];
    let originalStyles: { cssText: string }[] = [];

    const applyFixed = () => {
      headerCells = Array.from(grid.querySelectorAll<HTMLElement>('.dg-header-row > .dg-cell'));
      originalStyles = headerCells.map((cell) => ({ cssText: cell.style.cssText }));

      // Measure each cell's bounding rect before changing position
      const rects = headerCells.map((cell) => cell.getBoundingClientRect());

      for (let i = 0; i < headerCells.length; i++) {
        const cell = headerCells[i];
        const rect = rects[i];
        cell.style.position = 'fixed';
        cell.style.zIndex = '20';
        cell.style.top = stackOffsetCss();
        cell.style.left = `${rect.left}px`;
        cell.style.width = `${rect.width}px`;
        cell.style.height = `${headerRowHeight}px`;
        cell.style.display = 'flex';
        cell.style.backgroundColor = 'var(--background)';
      }

      // The grid's template rows keep reserving the header height, so rows don't jump up.
      isSticky = true;
    };

    const removeFixed = () => {
      for (let i = 0; i < headerCells.length; i++) headerCells[i].style.cssText = originalStyles[i].cssText;
      headerCells = [];
      originalStyles = [];
      isSticky = false;
    };

    const syncHorizontal = (rect?: DOMRect) => {
      if (!isSticky || headerCells.length === 0) return;
      const gridRect = rect ?? grid.getBoundingClientRect();
      const scrollLeft = grid.scrollLeft;
      const gridLeft = gridRect.left;
      const gridRight = gridRect.right;
      syncedLeft = gridLeft;
      syncedRight = gridRight;

      let currentLeft = gridLeft - scrollLeft;
      for (const cell of headerCells) {
        const w = Number.parseFloat(cell.style.width);
        cell.style.left = `${currentLeft}px`;

        const cellRight = currentLeft + w;
        cell.style.visibility = cellRight <= gridLeft || currentLeft >= gridRight ? 'hidden' : '';
        // Clips a fixed cell at the grid's edges, like the body's cells.
        const cutLeft = Math.max(0, gridLeft - currentLeft);
        const cutRight = Math.max(0, cellRight - gridRight);
        cell.style.clipPath = cutLeft || cutRight ? `inset(0 ${cutRight}px 0 ${cutLeft}px)` : '';

        currentLeft += w;
      }
    };

    const syncWidths = () => {
      if (!isSticky || headerCells.length === 0) return;
      const measuringCells = grid.querySelectorAll<HTMLElement>('[data-measuring-cell-key]');
      if (measuringCells.length === 0) return;

      const widths = Array.from(measuringCells, (mc) => mc.getBoundingClientRect().width);
      for (let i = 0; i < headerCells.length && i < widths.length; i++) headerCells[i].style.width = `${widths[i]}px`;

      syncHorizontal();
    };

    const update = () => {
      const rect = grid.getBoundingClientRect();
      // Read per frame: a bar above can change height, or leave in focus view, without the grid rendering.
      const pinTop = stackOffset(grid);
      const shouldStick = rect.top < pinTop && rect.bottom > pinTop + headerRowHeight;

      if (shouldStick && !isSticky) {
        applyFixed();
        syncHorizontal(rect);
      } else if (!shouldStick && isSticky) {
        removeFixed();
      } else if (isSticky && (rect.left !== syncedLeft || rect.right !== syncedRight)) {
        syncHorizontal(rect);
      }
    };

    const onScrollVertical = () => {
      cancelAnimationFrame(scrollRafId);
      scrollRafId = requestAnimationFrame(update);
    };

    const onScrollHorizontal = () => {
      if (!isSticky) return;
      cancelAnimationFrame(hScrollRafId);
      hScrollRafId = requestAnimationFrame(() => syncHorizontal());
    };

    const onResize = () => {
      if (!isSticky) return;
      cancelAnimationFrame(resizeRafId);
      resizeRafId = requestAnimationFrame(syncWidths);
      // Guarantees a final sync after resizing stops.
      clearTimeout(resizeSettleTimer);
      resizeSettleTimer = window.setTimeout(syncWidths, 150);
    };

    window.addEventListener('scroll', onScrollVertical, { passive: true });
    window.addEventListener('resize', onScrollVertical, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });
    grid.addEventListener('scroll', onScrollHorizontal, { passive: true });

    const resizeObserver = new ResizeObserver(onResize);
    for (const mc of grid.querySelectorAll('[data-measuring-cell-key]')) resizeObserver.observe(mc);

    update();

    return () => {
      cancelAnimationFrame(scrollRafId);
      cancelAnimationFrame(hScrollRafId);
      cancelAnimationFrame(resizeRafId);
      clearTimeout(resizeSettleTimer);
      resizeObserver.disconnect();
      window.removeEventListener('scroll', onScrollVertical);
      window.removeEventListener('resize', onScrollVertical);
      window.removeEventListener('resize', onResize);
      grid.removeEventListener('scroll', onScrollHorizontal);
      if (isSticky) removeFixed();
    };
  }, [gridRef, headerRowHeight, enabled]);
}
