// review:reviewed by:flipvanhaaren (2026-12-16, 002754d3)

import { create } from 'zustand';
import type { WaitingRelease } from '~/service-worker/app-update';

interface WaitingUpdate {
  /** Set when the waiting worker reports a release newer than this page. */
  release: WaitingRelease | undefined;
}

interface WaitingUpdateStoreState {
  /** Null when no update is waiting or after the prompt is dismissed. */
  update: WaitingUpdate | null;
  setUpdate: (update: WaitingUpdate | null) => void;
}

const useWaitingUpdateStore = create<WaitingUpdateStoreState>((set, get) => ({
  update: null,
  setUpdate: (update) => {
    if (update !== get().update) set({ update });
  },
}));

export { useWaitingUpdateStore as waitingUpdateStore };

export const useWaitingUpdate = () => useWaitingUpdateStore((state) => state.update);
