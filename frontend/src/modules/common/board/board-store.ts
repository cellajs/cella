// review:unreviewed

import { create } from 'zustand';
import { createJSONStorage, devtools, persist } from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';
import { isDebugMode } from '~/env';
import { idbKvStorage } from '~/query/idb-kv-storage';

interface BoardStoreState {
  /**
   * panelId => folded. The group reports each panel's state here, a panel with no stored width mounts folded from it,
   * and a write that unfolds a mounted panel is a command: BoardLayout forwards it to the group.
   */
  panelCollapseState: Record<string, boolean>;
  setPanelCollapsed: (panelId: string, collapsed: boolean) => void;

  activeBoardId: string | null;
  setActiveBoard: (boardId: string) => void;

  /** boardId => (panelId => width in px). */
  boardLayouts: Record<string, Record<string, number>>;
  updateBoardLayout: (boardId: string, layout: Record<string, number>) => void;

  boardPanelOrders: Record<string, Record<string, number>>;
  setPanelOrder: (boardId: string, panelId: string, displayOrder: number) => void;
  prunePanelOrders: (boardId: string, knownPanelIds: string[]) => void;

  reset: () => void;
}

const initStore = {
  panelCollapseState: {},
  activeBoardId: null,
  boardLayouts: {},
  boardPanelOrders: {},
} satisfies Partial<BoardStoreState>;

export const useBoardStore = create<BoardStoreState>()(
  devtools(
    persist(
      immer((set, get) => ({
        ...initStore,

        setPanelCollapsed: (panelId, collapsed) => {
          if (collapsed === (get().panelCollapseState[panelId] ?? false)) return;
          set((state) => {
            state.panelCollapseState[panelId] = collapsed;
          });
        },

        setActiveBoard: (activeBoardId) => {
          if (activeBoardId !== get().activeBoardId) set({ activeBoardId });
        },

        updateBoardLayout: (boardId, layout) =>
          set((state) => {
            state.boardLayouts[boardId] = layout;
          }),

        setPanelOrder: (boardId, panelId, displayOrder) => {
          if (get().boardPanelOrders[boardId]?.[panelId] === displayOrder) return;
          set((state) => {
            state.boardPanelOrders[boardId] = { ...state.boardPanelOrders[boardId], [panelId]: displayOrder };
          });
        },

        prunePanelOrders: (boardId, knownPanelIds) => {
          const orders = get().boardPanelOrders[boardId];
          if (!orders) return;
          const known = new Set(knownPanelIds);
          const stale = Object.keys(orders).filter((panelId) => !known.has(panelId));
          if (stale.length === 0) return;
          set((state) => {
            const target = state.boardPanelOrders[boardId];
            if (!target) return;
            for (const panelId of stale) delete target[panelId];
          });
        },

        reset: () => set(initStore),
      })),
      {
        version: 1,
        name: 'board',
        skipHydration: true,
        partialize: (state) => ({
          panelCollapseState: state.panelCollapseState,
          boardLayouts: state.boardLayouts,
          boardPanelOrders: state.boardPanelOrders,
        }),
        storage: createJSONStorage(() => idbKvStorage('board')),
      },
    ),
    { enabled: isDebugMode, name: 'board store' },
  ),
);

export { useBoardStore as boardStore };
