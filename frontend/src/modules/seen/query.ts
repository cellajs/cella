import { queryOptions } from '@tanstack/react-query';
import { getUnseenCounts } from 'sdk';
import { seenKeys } from '~/modules/seen/helpers';
import { noteUnseenReconciled } from '~/modules/seen/unseen-sync';

/** Exact unseen counts per channel for menu badges; each response replaces all local deltas (`noteUnseenReconciled`). */
export const unseenCountsQueryOptions = () =>
  queryOptions({
    queryKey: seenKeys.unseenCounts,
    queryFn: async () => {
      const counts = await getUnseenCounts();
      noteUnseenReconciled();
      return counts;
    },
    staleTime: 60 * 1000,
    // A badge that mounts keeps the counts it has: the app loader, catchup and window focus recount, and each recount can drop a delta that lands mid-read.
    refetchOnMount: false,
    refetchOnWindowFocus: true,
  });
