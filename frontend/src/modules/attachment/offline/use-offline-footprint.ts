import { queryOptions, useSuspenseQuery } from '@tanstack/react-query';
import { liveQuery } from 'dexie';
import i18n from 'i18next';
import { useEffect } from 'react';
import { offlineFilesRules, offlineFilesTiers } from '~/modules/attachment/offline/offline-files-store';
import { attachmentStorage } from '~/modules/attachment/offline/storage-service';
import { writeKeepingMark } from '~/query/basic/cache-mutations';
import { getLocalUserDb } from '~/query/local-user-db';
import { queryClient } from '~/query/query-client';

const readFootprint = async () => (getLocalUserDb() ? attachmentStorage.tierFootprint(offlineFilesTiers.map(offlineFilesRules)) : null);

/** Kept current by the hook's live query; a failed read resolves to null because the hook suspends on this query. */
const footprintQueryOptions = queryOptions({
  queryKey: ['offlineFootprint'],
  queryFn: () => readFootprint().catch(() => null),
  meta: { persist: false },
});

/** Null while signed out; suspends on the first read because a closed nav sheet panel runs no effects. */
export function useOfflineFootprint() {
  const { data: footprint } = useSuspenseQuery(footprintQueryOptions);
  useEffect(() => {
    const { queryKey } = footprintQueryOptions;
    const subscription = liveQuery(readFootprint).subscribe({
      next: (next) => writeKeepingMark(queryClient, queryKey, () => next),
      error: () => writeKeepingMark(queryClient, queryKey, () => null),
    });
    return () => subscription.unsubscribe();
  }, []);
  return footprint;
}

const almostFullRatio = 0.9;

export const isAlmostFull = (bytes: number, budget: number) => budget > 0 && bytes >= budget * almostFullRatio;

export const percentFull = (bytes: number, budget: number) => {
  const ratio = bytes > 0 ? Math.min(1, Math.max(0.01, bytes / budget)) : 0;
  return new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 0 }).format(ratio);
};
