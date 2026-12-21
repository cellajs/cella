// review:unreviewed

import { isRecord } from 'shared/utils/as-record';
import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';
import { isDebugMode } from '~/env';
import { type LocalUserStore, localUserPersist } from '~/query/idb-kv-storage';

interface AlertStoreState {
  alertsSeen: string[];

  setAlertSeen: (alertId: string) => void;
  reset: () => void;
}

const initStore = { alertsSeen: [] } satisfies Partial<AlertStoreState>;

export const useAlertStore = create<AlertStoreState>()(
  devtools(
    persist(
      immer((set, get) => ({
        ...initStore,
        setAlertSeen: (alertId) => {
          if (get().alertsSeen.includes(alertId)) return;
          set((state) => {
            state.alertsSeen.push(alertId);
          });
        },
        reset: () => set(initStore),
      })),
      {
        version: 2,
        migrate: (persisted) => ({
          alertsSeen: isRecord(persisted) && Array.isArray(persisted.alertsSeen) ? persisted.alertsSeen.filter((id) => typeof id === 'string') : [],
        }),
        partialize: (state) => ({ alertsSeen: state.alertsSeen }),
        ...localUserPersist('alerts', (): LocalUserStore => useAlertStore),
      },
    ),
    { enabled: isDebugMode, name: 'alert store' },
  ),
);

export { useAlertStore as alertStore };
