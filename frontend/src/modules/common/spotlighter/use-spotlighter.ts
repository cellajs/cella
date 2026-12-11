// review status:unreviewed

import { useEffect } from 'react';
import { create } from 'zustand';
import { useLatestCallback } from '~/hooks/use-latest-ref';
import { tw } from '~/utils/tw';

interface SpotlightEntry {
  id: string;
  /** Invoked on backdrop click and Esc while this entry is topmost. */
  onClose: () => void;
  /** The element the overlay dims; the whole page when absent. */
  scope?: Element;
}

interface SpotlighterState {
  /** Overlapping spotlights stack: the overlay stays up until the last entry closes. */
  stack: SpotlightEntry[];
  open: (entry: SpotlightEntry) => void;
  close: (id: string) => void;
}

/** The open spotlights of the one page-dim overlay, `Spotlighter`. */
export const useSpotlighter = create<SpotlighterState>((set) => ({
  stack: [],
  open: (entry) => set((state) => ({ stack: [...state.stack.filter((existing) => existing.id !== entry.id), entry] })),
  close: (id) => set((state) => ({ stack: state.stack.filter((entry) => entry.id !== id) })),
}));

/** @public A region inside a sheet passes its `sheetLayerOf` as `scope`, and the overlay dims only that sheet. */
export function useSpotlight(id: string, active: boolean, onClose: () => void, scope?: Element | null) {
  const handleClose = useLatestCallback(onClose);
  useEffect(() => {
    if (!active) return;
    useSpotlighter.getState().open({ id, onClose: handleClose, scope: scope ?? undefined });
    return () => useSpotlighter.getState().close(id);
  }, [id, active, handleClose, scope]);
}

/**
 * @public Raises a spotlit region above the overlay (z-110) and below dialogs, sheets and dropdowns (z-113+).
 * Apply it to the region's outermost element: an ancestor with a stacking context traps the region under the overlay.
 */
export const spotlightLift = tw('relative z-111');

/** @public `spotlightLift` for a virtua list row: a rule in styling/tailwind.css lifts the row's wrapper. */
export const spotlightLiftRow = 'spotlight-lift-row';

export { useSpotlighter as spotlighter };
