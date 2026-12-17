// review:unreviewed

import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';
import { isEmbedded } from '~/lib/embedded-context';
import { frameKvStorage } from '~/query/frame-storage';
import { idbKvStorage } from '~/query/idb-kv-storage';

interface UnsavedStoreState {
  /** Unsaved values by form id, untyped: values restored from disk may predate its form's current fields. */
  forms: Record<string, Record<string, unknown>>;

  setForm: (key: string, values: Record<string, unknown>) => void;
  /** Stores values only when the form has none stored. */
  restoreForm: (key: string, values: Record<string, unknown>) => void;
  resetForm: (key: string) => void;
  getForm: (key: string) => Record<string, unknown> | undefined;
  reset: () => void;
}

const initStore = { forms: {} } satisfies Partial<UnsavedStoreState>;

export const useUnsavedStore = create<UnsavedStoreState>()(
  persist(
    immer((set, get) => ({
      ...initStore,
      setForm: (key, values) =>
        set((state) => {
          state.forms[key] = values;
        }),
      restoreForm: (key, values) =>
        set((state) => {
          state.forms[key] ??= values;
        }),
      resetForm: (key) =>
        set((state) => {
          delete state.forms[key];
        }),
      getForm: (key) => get().forms[key],
      reset: () => set(initStore),
    })),
    {
      version: 1,
      name: 'unsaved',
      skipHydration: true,
      storage: createJSONStorage(() => (isEmbedded ? frameKvStorage('unsaved') : idbKvStorage('unsaved'))),
    },
  ),
);

export { useUnsavedStore as unsavedStore };
