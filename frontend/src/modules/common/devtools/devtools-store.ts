// review:unreviewed

import { appConfig } from 'shared';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface DevtoolsStoreState {
  /** Survives a reload, so a scan can profile the boot. */
  reactScan: boolean;
  setReactScan: (reactScan: boolean) => void;
}

export const devtoolsStore = create<DevtoolsStoreState>()(
  persist(
    (set) => ({
      reactScan: false,
      setReactScan: (reactScan) => set({ reactScan }),
    }),
    {
      name: `${appConfig.slug}-devtools`,
    },
  ),
);
