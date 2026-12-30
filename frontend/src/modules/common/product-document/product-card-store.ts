// review:unreviewed

import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { isDebugMode } from '~/env';

interface ProductCardState {
  /** The one product card being edited, app-wide. */
  editingId: string | null;
  /** Also expands the card, so it leaves editing at the height it was edited at. */
  startEditing: (id: string) => void;
  /** Leaves editing only when `id` is the card that holds it. */
  stopEditing: (id: string) => void;
  /** Cards whose long document the reader showed in full: held here, so a card that remounts keeps it. */
  expandedIds: Record<string, true>;
  expand: (id: string) => void;
  /** Clears all per-card state. A list calls it on unmount, so the state cannot grow for a whole session. */
  reset: () => void;
}

/** One editing card at a time, across product types: a live card holds a Yjs session and an autofocused editor. */
export const useProductCardStore = create<ProductCardState>()(
  devtools(
    (set) => ({
      editingId: null,
      startEditing: (id) =>
        set(
          (state) => (state.editingId === id ? state : { editingId: id, expandedIds: { ...state.expandedIds, [id]: true } }),
          undefined,
          'startEditing',
        ),
      stopEditing: (id) => set((state) => (state.editingId === id ? { editingId: null } : state), undefined, 'stopEditing'),
      expandedIds: {},
      expand: (id) => set((state) => ({ expandedIds: { ...state.expandedIds, [id]: true } }), undefined, 'expand'),
      reset: () => set({ editingId: null, expandedIds: {} }, undefined, 'reset'),
    }),
    { enabled: isDebugMode, name: 'product card store' },
  ),
);

export { useProductCardStore as productCardStore };
