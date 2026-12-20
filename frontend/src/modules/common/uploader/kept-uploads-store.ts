// review:unreviewed

import { create } from 'zustand';

interface KeptUploadsState {
  /** Files waiting in each kept queue, by `keepId`; absent before its dialog first opens. */
  countByKeepId: Partial<Record<string, number>>;
  setCount: (keepId: string, count: number) => void;
}

/** In memory alone: Uppy holds the files for the browser tab's life. */
export const keptUploadsStore = create<KeptUploadsState>()((set, get) => ({
  countByKeepId: {},
  setCount: (keepId, count) => {
    if (get().countByKeepId[keepId] === count) return;
    set((state) => ({ countByKeepId: { ...state.countByKeepId, [keepId]: count } }));
  },
}));

/** The files a closed upload dialog keeps for `keepId`. */
export const useKeptFileCount = (keepId: string) => keptUploadsStore((state) => state.countByKeepId[keepId] ?? 0);
