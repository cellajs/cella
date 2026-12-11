// review status:unreviewed

import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import { appConfig } from 'shared';
import { appOverlaySearchKeys } from '~/hooks/overlay-search-keys.app';
import { getProductDeepLink } from '~/lib/entity-modules';
import type { router } from '~/routes/router';
import { objectKeys } from '~/utils/object-keys';

type RoutesById = keyof typeof router.routesById;

interface UseSearchParamsOptions<T> {
  from?: RoutesById;
  /** Reads and writes the state in the URL; false keeps it local. */
  saveDataInSearch?: boolean;
  /** Values for absent keys: they let a list in local state show the sort its query sends. */
  defaults?: Partial<T>;
}

/** URL-driven overlay keys, left out of the state: an overlay's write must not re-render the table behind it. */
const isOverlaySearchKey = (key: string) =>
  key === 'userSheetId' ||
  key === 'groupId' ||
  appOverlaySearchKeys.includes(key) ||
  appConfig.productEntityTypes.some((entityType) => getProductDeepLink(entityType).param === key);

/** Sorts keys, so equal search content always serializes to the same string. */
const serializeSearch = (search: Record<string, unknown>) => {
  const withoutOverlays: Record<string, unknown> = {};
  for (const key of Object.keys(search).sort()) {
    if (!isOverlaySearchKey(key)) withoutOverlays[key] = search[key];
  }
  return JSON.stringify(withoutOverlays);
};

/** Search state of a table or list; stripping default values from the URL is up to the route. */
export function useSearchParams<T extends Record<string, string | string[] | boolean | undefined>>({
  from,
  saveDataInSearch = true,
  defaults = {},
}: UseSearchParamsOptions<T> = {}) {
  const navigate = useNavigate();
  const params = useParams(from ? { from, strict: true } : { strict: false });

  // A string select re-renders only when a key outside the overlays changes, not on every URL write
  const select = (search: Record<string, unknown>) => (saveDataInSearch ? serializeSearch(search) : '{}');
  const searchKey = useSearch(from ? { from, strict: true, select } : { strict: false, select });

  const readSearch = () => JSON.parse(searchKey) as T;

  const [currentSearch, setCurrentSearch] = useState<T>(readSearch);

  const setSearch = (newValues: Partial<T>) => {
    // Only the keys asked for: a second write in the same tick holds a stale `currentSearch`, and would undo the first
    const written: Partial<T> = {};
    for (const key of objectKeys(newValues)) {
      const value = newValues[key];
      // An empty value is absent in the URL; the route's zod defaults fill it back in on read
      const isEmpty = value === '' || (Array.isArray(value) && value.length === 0);
      written[key] = isEmpty ? undefined : value;
    }

    // A list compares by content: the router writes it comma-separated
    if (!objectKeys(written).some((key) => JSON.stringify(written[key]) !== JSON.stringify(currentSearch[key]))) return;

    setCurrentSearch((current) => ({ ...current, ...written }));
    if (saveDataInSearch) {
      navigate({
        replace: true,
        params,
        resetScroll: false,
        to: '.',
        search: (prev) => ({ ...prev, ...written }),
      });
    }
  };

  // A URL write by `setSearch` also reaches this check; only a change from elsewhere needs new state
  const [readSearchKey, setReadSearchKey] = useState(searchKey);
  if (readSearchKey !== searchKey) {
    setReadSearchKey(searchKey);
    if (saveDataInSearch && serializeSearch(currentSearch) !== searchKey) setCurrentSearch(readSearch());
  }

  const search = { ...currentSearch };
  for (const key of objectKeys(defaults)) {
    const fallback = defaults[key];
    if (search[key] === undefined && fallback !== undefined) search[key] = fallback;
  }

  return { search, setSearch };
}
