// review status:unreviewed

import { isRecord } from 'shared/utils/as-record';
import { create } from 'zustand';
import { createJSONStorage, devtools, persist } from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';
import { isDebugMode } from '~/env';
import { idbKvStorage } from '~/query/idb-kv-storage';

interface AlertStoreState {
  /** Ids of the banners and explainers the user dismissed. */
  alertsSeen: string[];
  /** Whether the last answer said the server is down; the offline mark follows the connection in `useOfflineMark`. */
  downAlert: boolean;

  setAlertSeen: (alertId: string) => void;
  setDownAlert: (downAlert: boolean) => void;
  reset: () => void;
}

const initStore: Pick<AlertStoreState, 'alertsSeen' | 'downAlert'> = { downAlert: false, alertsSeen: [] };

export const useAlertStore = create<AlertStoreState>()(
  devtools(
    immer(
      persist(
        (set, get) => ({
          ...initStore,
          setAlertSeen: (alertId) =>
            set((state) => {
              state.alertsSeen.push(alertId);
            }),
          setDownAlert: (downAlert) => {
            // Every API answer calls this, and each `set` writes the persisted store.
            if (downAlert === get().downAlert) return;

            set((state) => {
              state.downAlert = downAlert;
            });
          },
          reset: () => set((state) => ({ ...state, ...initStore }), true),
        }),
        {
          // Version 2 stores no down alert: a reload never shows an outage that has ended.
          version: 2,
          migrate: (persisted) => ({
            alertsSeen:
              isRecord(persisted) && Array.isArray(persisted.alertsSeen)
                ? persisted.alertsSeen.filter((id): id is string => typeof id === 'string')
                : [],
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
