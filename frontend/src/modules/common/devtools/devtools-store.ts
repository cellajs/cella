// review:unreviewed

import { appConfig } from 'shared';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface DevtoolsStoreState {
  syncDevtoolsOpen: boolean;
  /** Survives a reload, so a scan can profile the boot. */
  reactScan: boolean;
}

export const useDevtoolsStore = create<DevtoolsStoreState>()(
  persist((): DevtoolsStoreState => ({ syncDevtoolsOpen: false, reactScan: false }), {
    name: `${appConfig.slug}-devtools`,
    partialize: ({ reactScan }) => ({ reactScan }),
  }),
);

export { useDevtoolsStore as devtoolsStore };
