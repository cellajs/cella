// review:unreviewed

import { useEffect } from 'react';
import { create } from 'zustand';
import { useLatestCallback } from '~/hooks/use-latest-ref';

interface SpotlightEntry {
  id: string;
  /** Invoked on backdrop click and Esc while this entry is topmost. */
  onClose: () => void;
  /** The element the overlay dims; the whole page when absent. */
  region?: Element;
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

/** @public A spotlight inside a sheet passes its `sheetLayerOf` as `region`, and the overlay dims only that sheet. */
export function useSpotlight(id: string, active: boolean, onClose: () => void, region?: Element | null) {
  const handleClose = useLatestCallback(onClose);
  useEffect(() => {
    if (!active) return;
    useSpotlighter.getState().open({ id, onClose: handleClose, region: region ?? undefined });
    return () => useSpotlighter.getState().close(id);
  }, [id, active, handleClose, region]);
}

export { useSpotlighter as spotlighter };
