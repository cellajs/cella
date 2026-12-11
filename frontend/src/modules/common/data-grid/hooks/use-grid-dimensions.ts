// review status:unreviewed

import { type RefObject, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { getScrollParent, viewportTopOf } from '~/utils/scroll-parent';

interface GridDimensions {
  viewportHeight: number;
  /** Scroll offset into the grid, clamped to its height and rounded to `scrollStep`. */
  scrollTop: number;
  /** False until the first measurement commits: before it, `viewportHeight` and `scrollTop` are placeholders. */
  measured: boolean;
}

interface GridDimensionsResult extends GridDimensions {
  gridRef: RefObject<HTMLDivElement | null>;
}

const initialDimensions: GridDimensions = { viewportHeight: 1, scrollTop: 0, measured: false };
const getServerSnapshot = () => initialDimensions;

/** Scrolling commits at most once per step; the 16px rounding error stays inside the overscan of `useViewportRows`. */
const scrollStep = 32;

/** Measures the scroll container for row virtualization only: CSS sizes the columns. */
export function useGridDimensions(scrollContainerRef?: RefObject<HTMLElement | null>, enableRowVirtualization = true): GridDimensionsResult {
  const gridRef = useRef<HTMLDivElement>(null);
  const snapshotRef = useRef<GridDimensions>(initialDimensions);
  // The layout effect reads the notifier from this ref and does not re-run when `subscribe` runs again.
  const notifyRef = useRef<() => void>(() => {});

  const subscribe = (onStoreChange: () => void) => {
    notifyRef.current = onStoreChange;
    return () => {
      notifyRef.current = () => {};
    };
  };

  const getSnapshot = () => snapshotRef.current;

  const dimensions = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useLayoutEffect(() => {
    const { ResizeObserver } = window;
    const grid = gridRef.current;

    // SSR, jsdom and some browsers have no `ResizeObserver`.
    if (ResizeObserver == null || grid == null) return;

    const scrollContainer = scrollContainerRef?.current ?? getScrollParent(grid);
    const isWindowScroll = !(scrollContainer instanceof HTMLElement);

    // useSyncExternalStore re-reads getSnapshot after notify and bails out on an identical reference.
    const commit = (next: GridDimensions) => {
      if (next === snapshotRef.current) return;
      snapshotRef.current = next;
      notifyRef.current();
    };

    let rafId = 0;
    const scheduleUpdate = (fn: () => void) => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(fn);
    };

    const measureScroll = (prev: GridDimensions): GridDimensions => {
      const rect = grid.getBoundingClientRect();
      const viewportHeight = isWindowScroll ? window.innerHeight : scrollContainer.clientHeight;
      const viewportTop = viewportTopOf(scrollContainer);

      // Clamped: scrolling while the grid is out of view leaves the snapshot unchanged.
      const offset = Math.min(Math.max(0, viewportTop - rect.top), rect.height);
      const scrollTop = Math.round(offset / scrollStep) * scrollStep;

      // The first measurement commits even when it matches the placeholders.
      if (prev.measured && prev.viewportHeight === viewportHeight && prev.scrollTop === scrollTop) return prev;

      return { viewportHeight, scrollTop, measured: true };
    };

    commit(measureScroll(initialDimensions));

    const remeasure = () => scheduleUpdate(() => commit(measureScroll(snapshotRef.current)));

    // Without row virtualization scrollTop is unused, and these listeners would only cause rerenders.
    let resizeObserver: ResizeObserver | null = null;
    if (enableRowVirtualization) {
      if (isWindowScroll) {
        window.addEventListener('scroll', remeasure, { passive: true });
        window.addEventListener('resize', remeasure, { passive: true });
      } else {
        scrollContainer.addEventListener('scroll', remeasure, { passive: true });
        resizeObserver = new ResizeObserver(remeasure);
        resizeObserver.observe(scrollContainer);
      }
    }

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      if (isWindowScroll) {
        window.removeEventListener('scroll', remeasure);
        window.removeEventListener('resize', remeasure);
      } else {
        scrollContainer.removeEventListener('scroll', remeasure);
      }
    };
  }, [scrollContainerRef, enableRowVirtualization]);

  return { gridRef, ...dimensions };
}
