// review:unreviewed

import { useEffect } from 'react';
import { create } from 'zustand';
import { useLatestCallback } from '~/hooks/use-latest-ref';

interface SpotlightEntry {
  id: string;
  /** A backdrop click or Esc while this entry is topmost; its owner decides whether to close. */
  onDismiss: () => void;
  /** The element the overlay dims; the whole page when absent. */
  region?: Element;
}

interface SpotlighterStoreState {
  /** Overlapping spotlights stack: the overlay stays up until the last entry closes. */
  stack: SpotlightEntry[];
  open: (entry: SpotlightEntry) => void;
  close: (id: string) => void;
}

/** The open spotlights of the one page-dim overlay, `Spotlighter`. */
export const useSpotlighter = create<SpotlighterStoreState>((set) => ({
  stack: [],
  open: (entry) => set((state) => ({ stack: [...state.stack.filter((existing) => existing.id !== entry.id), entry] })),
  close: (id) => set((state) => ({ stack: state.stack.filter((entry) => entry.id !== id) })),
}));

/** @public A spotlight inside a sheet passes its `sheetLayerOf` as `region`, and the overlay dims only that sheet. */
export function useSpotlight(id: string, active: boolean, onDismiss: () => void, region?: Element | null) {
  const handleDismiss = useLatestCallback(onDismiss);
  useEffect(() => {
    if (!active) return;
    useSpotlighter.getState().open({ id, onDismiss: handleDismiss, region: region ?? undefined });
    return () => useSpotlighter.getState().close(id);
  }, [id, active, handleDismiss, region]);
}

/** Whether a spotlight is open inside `sheet`: Esc then dismisses the spotlight and leaves the sheet open. */
export const hasSpotlightIn = (sheet: Element | null) => useSpotlighter.getState().stack.some(({ region }) => !!region && !!sheet?.contains(region));

export { useSpotlighter as spotlighter };
