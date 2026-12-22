// review:unreviewed

import { appConfig } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { memoryBoot, memoryStorage } from '~/lib/memory-boot';
import { addRecentSearch, type RecentSearch, readWordsOnlySearches, withoutRecentEntry } from '~/utils/recent-searches';

interface DocsSearchStoreState {
  recentSearches: RecentSearch[];
  saveRecentSearch: (search: RecentSearch) => void;
  removeRecentSearch: (search: RecentSearch) => void;
}

/** In localStorage: the per-user idb store no-ops while signed out and would drop a visitor's history. */
export const useDocsSearchStore = create<DocsSearchStoreState>()(
  persist(
    (set, get) => ({
      recentSearches: [],
      saveRecentSearch: (search) => {
        const recentSearches = addRecentSearch(get().recentSearches, search);
        if (recentSearches !== get().recentSearches) set({ recentSearches });
      },
      removeRecentSearch: (search) => {
        const recentSearches = withoutRecentEntry(get().recentSearches, search);
        if (recentSearches !== get().recentSearches) set({ recentSearches });
      },
    }),
    {
      name: `${appConfig.slug}-docs-search`,
      storage: createJSONStorage(() => (memoryBoot ? memoryStorage(localStorage) : localStorage)),
      // Version 0 kept the words of a recent search alone
      version: 1,
      migrate: (persisted) => ({ recentSearches: readWordsOnlySearches(isRecord(persisted) ? persisted.recentSearches : undefined) }),
    },
  ),
);

export { useDocsSearchStore as docsSearchStore };
