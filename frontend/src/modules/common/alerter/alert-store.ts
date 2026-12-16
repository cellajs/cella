// review:unreviewed

import { isRecord } from 'shared/utils/as-record';
import { create } from 'zustand';
import { createJSONStorage, devtools, persist } from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';
import { isDebugMode } from '~/env';
import { idbKvStorage } from '~/query/idb-kv-storage';

interface AlertStoreState {
  alertsSeen: string[];

  setAlertSeen: (alertId: string) => void;
  reset: () => void;
}

const initStore: Pick<AlertStoreState, 'alertsSeen'> = { alertsSeen: [] };

export const useAlertStore = create<AlertStoreState>()(
  devtools(
    immer(
      persist(
        (set) => ({
          ...initStore,
          setAlertSeen: (alertId) =>
            set((state) => {
              state.alertsSeen.push(alertId);
            }),
          reset: () => set((state) => ({ ...state, ...initStore }), true),
        }),
        {
          version: 2,
          migrate: (persisted) => ({
            alertsSeen: isRecord(persisted) && Array.isArray(persisted.alertsSeen) ? persisted.alertsSeen.filter((id) => typeof id === 'string') : [],
          }),
          name: 'alerts',
          skipHydration: true,
          partialize: (state) => ({ alertsSeen: state.alertsSeen }),
          storage: createJSONStorage(() => idbKvStorage('alerts')),
        },
      ),
    ),
    { enabled: isDebugMode, name: 'alert store' },
  ),
);

export { useAlertStore as alertStore };
