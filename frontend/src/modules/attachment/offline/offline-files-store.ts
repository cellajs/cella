// review:unreviewed

import { appConfig } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { idbKvStorage } from '~/query/idb-kv-storage';

/** The slider shows the tiers in this order. */
export const offlineFilesTiers = ['off', 'previews', 'recent', 'all'] as const;
export type OfflineFilesTier = (typeof offlineFilesTiers)[number];

export interface OfflineFilesRules {
  /** Thumbnail and preview variants. */
  previews: boolean;
  /** The file in the variants a viewer shows: converted, else original, and both for a text file. */
  files: boolean;
  /** What the downloads may take on this device; the newest attachments are kept. */
  budgetBytes: number;
}

const megabyte = 1024 * 1024;

const tierRules: Record<OfflineFilesTier, OfflineFilesRules> = {
  off: { previews: false, files: false, budgetBytes: 0 },
  previews: { previews: true, files: false, budgetBytes: 50 * megabyte },
  recent: { previews: true, files: true, budgetBytes: 250 * megabyte },
  all: { previews: true, files: true, budgetBytes: Number.POSITIVE_INFINITY },
};

export const offlineFilesRules = (tier: OfflineFilesTier): OfflineFilesRules => {
  const rules = tierRules[tier];
  return { ...rules, budgetBytes: Math.min(rules.budgetBytes, appConfig.localBlobStorage.maxTotalBytes) };
};

/** A touch device keeps previews only until its user picks more: phones have less room and often pay for data. */
export const defaultOfflineFilesTier = (): OfflineFilesTier => (globalThis.matchMedia('(pointer: coarse)').matches ? 'previews' : 'recent');

interface OfflineFilesStoreState {
  /** Null until the user picks a tier on this device; `defaultOfflineFilesTier` applies meanwhile. */
  tier: OfflineFilesTier | null;
  setTier: (tier: OfflineFilesTier) => void;
  reset: () => void;
}

const initStore = { tier: null } satisfies Partial<OfflineFilesStoreState>;

export const useOfflineFilesStore = create<OfflineFilesStoreState>()(
  persist(
    (set, get) => ({
      ...initStore,
      setTier: (tier) => {
        if (tier !== get().tier) set({ tier });
      },
      reset: () => set(initStore),
    }),
    {
      version: 1,
      name: 'offline-files',
      skipHydration: true,
      partialize: ({ tier }) => ({ tier }),
      merge: (persisted, current) => {
        const stored = isRecord(persisted) ? persisted.tier : null;
        return { ...current, tier: offlineFilesTiers.find((tier) => tier === stored) ?? null };
      },
      storage: createJSONStorage(() => idbKvStorage('offline-files')),
    },
  ),
);

export { useOfflineFilesStore as offlineFilesStore };

export const currentOfflineFilesTier = (): OfflineFilesTier => useOfflineFilesStore.getState().tier ?? defaultOfflineFilesTier();
