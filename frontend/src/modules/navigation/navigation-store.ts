// review:unreviewed

import { isRecord } from 'shared/utils/as-record';
import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';
import { isDebugMode } from '~/env';
import type { NavItemId, RecentSelection } from '~/modules/navigation/types';
import { type LocalUserStore, localUserPersist } from '~/query/idb-kv-storage';
import { addRecentSearch, type RecentSearch, readWordsOnlySearches, withoutRecentEntry } from '~/utils/recent-searches';

interface NavigationStoreState {
  recentSearches: RecentSearch[]; // Searches in AppSearch that opened a result
  saveRecentSearch: (search: RecentSearch) => void;
  removeRecentSearch: (search: RecentSearch) => void;

  recentSelections: RecentSelection[]; // Most recent first
  /** Drops entries `isAvailable` rejects: an entry that can no longer open holds no place. */
  saveRecentSelection: (entry: RecentSelection, isAvailable: (entry: RecentSelection) => boolean) => void;
  removeRecentSelection: (id: string) => void;

  navSheetOpen: NavItemId | null;
  navSheetOrganizationId: string | null; // Organization the menu sheet holds alone; null while it lists every channel
  /** Closing keeps `navSheetOrganizationId`: the sheet leaves as it was. */
  setNavSheetOpen: (navSheetOpen: NavItemId | null, organizationId?: string) => void;

  lastOrganizationId: string | null; // Organization the menu sheet last held alone

  keepNavOpen: boolean; // Nav sheet stays open beside the content
  setKeepNavOpen: (keepNavOpen: boolean) => void;

  keepOpenPreference: boolean; // User preference behind keepNavOpen
  setKeepOpenPreference: (keepOpenPreference: boolean) => void;

  activeSections: Record<string, boolean>; // Expanded state per section the user toggled, including hidden ones
  setSectionOpen: (sectionKey: string, open: boolean) => void;

  navSheetPanel: string | null; // Open bottom panel of a nav sheet; at most one
  toggleNavSheetPanel: (panel: string) => void;

  floatingNavActive: boolean; // Floating nav is visible, which hides the bottom bar
  setFloatingNavActive: (floatingNavActive: boolean) => void;

  reset: () => void;
}

const maxRecentSelections = 6;

const initStore = {
  recentSearches: [],
  recentSelections: [],
  navSheetOpen: null,
  navSheetOrganizationId: null,
  lastOrganizationId: null,
  keepNavOpen: false, // Managed reactively by app-nav effect
  keepOpenPreference: false,
  floatingNavActive: false,
  activeSections: {},
  navSheetPanel: null,
} satisfies Partial<NavigationStoreState>;

export const useNavigationStore = create<NavigationStoreState>()(
  devtools(
    persist(
      immer((set, get) => ({
        ...initStore,
        saveRecentSearch: (search) => {
          const recentSearches = addRecentSearch(get().recentSearches, search);
          // An unchanged list would still write the persisted store
          if (recentSearches === get().recentSearches) return;
          set((state) => {
            state.recentSearches = recentSearches;
          });
        },
        removeRecentSearch: (search) => {
          const recentSearches = withoutRecentEntry(get().recentSearches, search);
          if (recentSearches === get().recentSearches) return;
          set((state) => {
            state.recentSearches = recentSearches;
          });
        },
        saveRecentSelection: (entry, isAvailable) => {
          const rest = get().recentSelections.filter((other) => other.id !== entry.id && isAvailable(other));
          set((state) => {
            state.recentSelections = [entry, ...rest].slice(0, maxRecentSelections);
          });
        },
        removeRecentSelection: (id) => {
          const recentSelections = get().recentSelections;
          if (!recentSelections.some((entry) => entry.id === id)) return;
          set((state) => {
            state.recentSelections = recentSelections.filter((entry) => entry.id !== id);
          });
        },
        setNavSheetOpen: (navSheetOpen, organizationId) => {
          set((state) => {
            state.navSheetOpen = navSheetOpen;
            if (!navSheetOpen) {
              state.navSheetPanel = null;
              return;
            }
            state.navSheetOrganizationId = organizationId ?? null;
            if (organizationId) state.lastOrganizationId = organizationId;
          });
        },
        setKeepNavOpen: (keepNavOpen) => {
          if (keepNavOpen !== get().keepNavOpen) set({ keepNavOpen });
        },
        setKeepOpenPreference: (keepOpenPreference) => {
          if (keepOpenPreference !== get().keepOpenPreference) set({ keepOpenPreference });
        },
        setFloatingNavActive: (floatingNavActive) => {
          if (floatingNavActive !== get().floatingNavActive) set({ floatingNavActive });
        },
        setSectionOpen: (sectionKey, open) => {
          set((state) => {
            state.activeSections[sectionKey] = open;
          });
        },
        toggleNavSheetPanel: (panel) => {
          set((state) => {
            state.navSheetPanel = state.navSheetPanel === panel ? null : panel;
          });
        },
        reset: () => set(initStore),
      })),
      {
        // Version 1 kept recent selections per entity type, which start over; version 2 kept the words of a recent search alone;
        // version 3 held null before a section was toggled
        version: 4,
        migrate: (persisted, version) => {
          const stored = isRecord(persisted) ? persisted : {};
          return {
            ...stored,
            recentSelections: version < 2 ? [] : stored.recentSelections,
            recentSearches: readWordsOnlySearches(stored.recentSearches),
            activeSections: stored.activeSections ?? {},
          };
        },
        ...localUserPersist('navigation', (): LocalUserStore => useNavigationStore),
        partialize: (state) => ({
          keepOpenPreference: state.keepOpenPreference,
          activeSections: state.activeSections,
          recentSearches: state.recentSearches,
          recentSelections: state.recentSelections,
          lastOrganizationId: state.lastOrganizationId,
        }),
      },
    ),
    { enabled: isDebugMode, name: 'navigation store' },
  ),
);

export { useNavigationStore as navigationStore };
