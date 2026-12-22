// review:unreviewed

import { appConfig } from 'shared';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { memoryBoot, memoryStorage } from '~/lib/memory-boot';
import { addRecentSearch, withoutRecentEntry } from '~/utils/recent-searches';

interface DocsSearchStoreState {
  recentSearches: string[];
  saveRecentSearch: (value: string) => void;
  removeRecentSearch: (value: string) => void;
}

/** In localStorage: the per-user idb store no-ops while signed out and would drop a visitor's history. */
export const useDocsSearchStore = create<DocsSearchStoreState>()(
  persist(
    (set, get) => ({
      recentSearches: [],
      saveRecentSearch: (value) => {
        const recentSearches = addRecentSearch(get().recentSearches, value);
        if (recentSearches !== get().recentSearches) set({ recentSearches });
      },
      removeRecentSearch: (value) => {
        const recentSearches = withoutRecentEntry(get().recentSearches, value);
        if (recentSearches !== get().recentSearches) set({ recentSearches });
      },
    }),
    { name: `${appConfig.slug}-docs-search`, storage: createJSONStorage(() => (memoryBoot ? memoryStorage(localStorage) : localStorage)) },
  ),
);

export { useDocsSearchStore as docsSearchStore };
