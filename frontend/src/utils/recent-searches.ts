// review:flipvanhaaren status:reviewed (2026-12-12, f14d0040)

const maxRecentSearches = 5;

const normalize = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Adds a query first, and of variants that contain one another keeps the most detailed. */
export function addRecentSearch(searches: string[], value: string): string[] {
  const trimmed = value.trim();
  const normalized = normalize(trimmed);
  if (normalized.length < 3) return searches;

  // The most detailed variant survives; a tie keeps the fresh input.
  let keep = trimmed;
  const rest: string[] = [];
  for (const entry of searches) {
    const entryNormalized = normalize(entry);
    if (entryNormalized.includes(normalized)) {
      if (entryNormalized.length > normalize(keep).length) keep = entry;
      continue;
    }
    if (normalized.includes(entryNormalized)) continue; // new value is the more detailed variant
    rest.push(entry);
  }

  return [keep, ...rest].slice(0, maxRecentSearches);
}

export const withoutRecentSearch = (searches: string[], value: string): string[] =>
  searches.includes(value) ? searches.filter((entry) => entry !== value) : searches;

/** @public */
export const withoutRecentEntry = <T>(entries: T[], entry: T): T[] => {
  const key = JSON.stringify(entry);
  return entries.filter((other) => JSON.stringify(other) !== key);
};

/** @public */
export const addRecentEntry = <T>(entries: T[], entry: T): T[] => [entry, ...withoutRecentEntry(entries, entry)].slice(0, maxRecentSearches);

/** A bare index typed into an empty input picks that history entry: the list shows only while the input is empty. */
export function resolveSearchInput(previous: string, next: string, searches: string[]): string {
  const isHistoryPick = previous === '' && /^\d+$/.test(next) && Number(next) < searches.length;
  return isHistoryPick ? searches[Number(next)] : next;
}
