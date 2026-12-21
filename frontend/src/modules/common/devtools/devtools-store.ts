// review:unreviewed

import { appConfig } from 'shared';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { memoryBoot, memoryStorage } from '~/lib/memory-boot';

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
    { name: `${appConfig.slug}-devtools`, storage: createJSONStorage(() => (memoryBoot ? memoryStorage(localStorage) : localStorage)) },
  ),
);
