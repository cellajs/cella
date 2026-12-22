// review:reviewed by:flipvanhaaren (2026-12-12, f14d0040)

const maxRecentSearches = 5;

const normalize = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** A search to run again: its words and the values chosen per filter key, with no key for a filter left open. */
export interface RecentSearch {
  q: string;
  filters: Partial<Record<string, string[]>>;
}

/** Adds a search first; of searches with equal filters whose words contain one another, keeps the most detailed. */
export function addRecentSearch(searches: RecentSearch[], search: RecentSearch): RecentSearch[] {
  const fresh = { ...search, q: search.q.trim() };
  const normalized = normalize(fresh.q);
  const filtersKey = JSON.stringify(fresh.filters);
  if (normalized.length < 3 && filtersKey === '{}') return searches;

  // The most detailed variant survives; a tie keeps the fresh search.
  let keep = fresh;
  const rest: RecentSearch[] = [];
  for (const entry of searches) {
    const entryNormalized = normalize(entry.q);
    if (JSON.stringify(entry.filters) !== filtersKey) rest.push(entry);
    else if (entryNormalized.includes(normalized)) {
      if (entryNormalized.length > normalize(keep.q).length) keep = entry;
    } else if (!normalized.includes(entryNormalized)) rest.push(entry);
  }

  return [keep, ...rest].slice(0, maxRecentSearches);
}

/** Stored recent searches of a build that kept the words alone, as searches without filters. */
export const readWordsOnlySearches = (stored: unknown): RecentSearch[] =>
  Array.isArray(stored) ? stored.flatMap((entry) => (typeof entry === 'string' ? [{ q: entry, filters: {} }] : [])) : [];

/** Returns `entries` itself when nothing matches: a store then skips its persisted write. */
export const withoutRecentEntry = <T>(entries: T[], entry: T): T[] => {
  const key = JSON.stringify(entry);
  const rest = entries.filter((other) => JSON.stringify(other) !== key);
  return rest.length === entries.length ? entries : rest;
};

export const addRecentEntry = <T>(entries: T[], entry: T): T[] => [entry, ...withoutRecentEntry(entries, entry)].slice(0, maxRecentSearches);
