// review:reviewed by:flipvanhaaren (2026-12-16, 002754d3)

import { create } from 'zustand';
import type { WaitingRelease } from '~/service-worker/app-update';

interface WaitingUpdate {
  /** Set when the waiting worker names a release newer than this page's. */
  release: WaitingRelease | undefined;
}

interface WaitingUpdateStoreState {
  /** Null while no new version waits to take over, or once its prompt is closed. */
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
