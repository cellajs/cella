// review:reviewed by:flipvanhaaren (2026-12-12, 6cb7d947)

import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import { objectKeys } from 'shared/utils/object-keys';
import type { z } from 'zod';
import type { router } from '~/routes/router';

type RoutesById = keyof typeof router.routesById;

type ListSearchSchema = z.ZodObject<Record<string, z.ZodType<string | string[] | boolean | undefined>>>;

interface UseSearchParamsOptions<S extends ListSearchSchema> {
  /** The list's own search keys. Any other key in the URL, such as an open sheet's, stays out of its state. */
  schema: S;
  from?: RoutesById;
  /** Reads and writes the state in the URL; false keeps it local. */
  saveDataInSearch?: boolean;
  /** Values for absent keys: they let a list in local state show the sort its query sends. */
  defaults?: Partial<z.output<S>>;
}

/** Reads `keys` in their given order: equal search content always serializes to the same string. */
const serializeSearch = (search: Record<string, unknown>, keys: string[]) =>
  JSON.stringify(Object.fromEntries(keys.map((key) => [key, search[key]])));

/** Search state of a table or list; stripping default values from the URL is up to the route. */
export function useSearchParams<S extends ListSearchSchema>({ schema, from, saveDataInSearch = true, defaults = {} }: UseSearchParamsOptions<S>) {
  type T = z.output<S>;

  const navigate = useNavigate();
  const params = useParams(from ? { from, strict: true } : { strict: false });
  const keys = Object.keys(schema.shape);

  // A string select re-renders only when a key of the list changes, not on every URL write
  const select = (search: Record<string, unknown>) => (saveDataInSearch ? serializeSearch(search, keys) : '{}');
  const searchKey = useSearch(from ? { from, strict: true, select } : { strict: false, select });

  const readSearch = () => JSON.parse(searchKey) as T;

  const [currentSearch, setCurrentSearch] = useState<T>(readSearch);

  const setSearch = (newValues: Partial<T>) => {
    // Only the keys asked for: a second write in the same tick holds a stale `currentSearch`, and would undo the first
    const kept: Partial<T> = {};
    const written: Partial<T> = {};
    for (const key of objectKeys(newValues)) {
      const value = newValues[key];
      // An empty value is absent in the URL; the state holds what a read of the absent key gives: no string, an empty list
      kept[key] = value === '' ? undefined : value;
      written[key] = Array.isArray(value) && value.length === 0 ? undefined : kept[key];
    }

    // A list compares by content: the router writes it comma-separated
    if (!objectKeys(kept).some((key) => JSON.stringify(kept[key]) !== JSON.stringify(currentSearch[key]))) return;

    setCurrentSearch((current) => ({ ...current, ...kept }));
    if (saveDataInSearch) {
      void navigate({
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
    if (saveDataInSearch && serializeSearch(currentSearch, keys) !== searchKey) setCurrentSearch(readSearch());
  }

  const search = { ...currentSearch };
  for (const key of objectKeys(defaults)) {
    const fallback = defaults[key];
    if (search[key] === undefined && fallback !== undefined) search[key] = fallback;
  }

  return { search, setSearch };
}
