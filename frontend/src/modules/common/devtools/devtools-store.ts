// review:unreviewed

import { appConfig } from 'shared';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface DevtoolsStoreState {
  syncDevtoolsOpen: boolean;
  setSyncDevtoolsOpen: (syncDevtoolsOpen: boolean) => void;

  /** Survives a reload, so a scan can profile the boot. */
  reactScan: boolean;
  setReactScan: (reactScan: boolean) => void;
}

export const useDevtoolsStore = create<DevtoolsStoreState>()(
  persist(
    (set) => ({
      syncDevtoolsOpen: false,
      setSyncDevtoolsOpen: (syncDevtoolsOpen) => set({ syncDevtoolsOpen }),
      reactScan: false,
      setReactScan: (reactScan) => set({ reactScan }),
    }),
    {
      name: `${appConfig.slug}-devtools`,
      partialize: ({ reactScan }) => ({ reactScan }),
    },
  ),
);

export { useDevtoolsStore as devtoolsStore };
