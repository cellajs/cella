// review:reviewed by:flipvanhaaren (2026-12-16, a9e8f188)

import { create } from 'zustand';

interface ServerDownStoreState {
  /** Whether the last answer said the server is down; the offline badge follows the connection in `useOfflineShown`. */
  down: boolean;
  setDown: (down: boolean) => void;
}

const useServerDownStore = create<ServerDownStoreState>((set, get) => ({
  down: false,
  // Every API answer calls this.
  setDown: (down) => {
    if (down !== get().down) set({ down });
  },
}));

export { useServerDownStore as serverDownStore };

export const useServerDown = () => useServerDownStore((state) => state.down);
