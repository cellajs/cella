// review:unreviewed

import { create } from 'zustand';

interface ServerDownState {
  /** Whether the last answer said the server is down; the offline mark follows the connection in `useOfflineMark`. */
  down: boolean;
  setDown: (down: boolean) => void;
}

export const serverDownStore = create<ServerDownState>((set, get) => ({
  down: false,
  // Every API answer calls this.
  setDown: (down) => {
    if (down !== get().down) set({ down });
  },
}));

export const useServerDown = () => serverDownStore((state) => state.down);
