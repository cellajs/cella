// review:reviewed by:flipvanhaaren (2026-12-16, a9e8f188)

import { create } from 'zustand';

interface ServerDownStoreState {
  /** True when the last API response reported `service_unavailable`. */
  down: boolean;
  setDown: (down: boolean) => void;
}

const useServerDownStore = create<ServerDownStoreState>((set, get) => ({
  down: false,
  // Called on every API response; avoid redundant store notifications.
  setDown: (down) => {
    if (down !== get().down) set({ down });
  },
}));

export { useServerDownStore as serverDownStore };

export const useServerDown = () => useServerDownStore((state) => state.down);
