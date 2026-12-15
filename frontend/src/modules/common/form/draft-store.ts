// review:unreviewed

import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';
import { idbKvStorage } from '~/query/idb-kv-storage';

interface DraftStoreState {
  /** Draft values by form id, untyped: a draft restored from disk may predate its form's current fields. */
  forms: Record<string, Record<string, unknown>>;

  setForm: (key: string, values: Record<string, unknown>) => void;
  /** Stores values from outside the form, e.g. a refused create's, only when the form has no draft. */
  restoreForm: (key: string, values: Record<string, unknown>) => void;
  resetForm: (key: string) => void;
  getForm: (key: string) => Record<string, unknown> | undefined;
  /** Clears the drafts in memory. */
  reset: () => void;
}

const initStore: Pick<DraftStoreState, 'forms'> = { forms: {} };

export const useDraftStore = create<DraftStoreState>()(
  immer(
    persist(
      (set, get) => ({
        ...initStore,
        setForm: (key, values) =>
          set((state) => {
            state.forms[key] = values;
          }),
        restoreForm: (key, values) =>
          set((state) => {
            state.forms[key] ??= values;
          }),
        resetForm: (key: string) =>
          set((state) => {
            delete state.forms[key];
          }),
        getForm: (key) => get().forms[key],
        reset: () => set(initStore),
      }),
      { version: 1, name: 'drafts', skipHydration: true, storage: createJSONStorage(() => idbKvStorage('drafts')) },
    ),
  ),
);

export { useDraftStore as draftStore };
