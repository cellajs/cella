// review:unreviewed

import { createStore } from 'zustand/vanilla';

interface TabCoordinatorStoreState {
  isLeader: boolean;
  isReady: boolean;
  setIsLeader: (isLeader: boolean) => void;
  setIsReady: (isReady: boolean) => void;
}

export const tabCoordinatorStore = createStore<TabCoordinatorStoreState>((set) => ({
  isLeader: false,
  isReady: false,
  setIsLeader: (isLeader) => set({ isLeader }),
  setIsReady: (isReady) => set({ isReady }),
}));

export const isLeader = (): boolean => tabCoordinatorStore.getState().isLeader;
