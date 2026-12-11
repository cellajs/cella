// review status:unreviewed

import { queryOptions } from '@tanstack/react-query';
import { getUnseenCounts } from 'sdk';
import { seenKeys } from '~/modules/seen/helpers';
import { noteUnseenReconciled } from '~/modules/seen/unseen-sync';

/** Exact unseen counts per channel; each response replaces all local deltas. */
export const unseenCountsQueryOptions = () =>
  queryOptions({
    queryKey: seenKeys.unseenCounts,
    queryFn: async () => {
      const counts = await getUnseenCounts();
      noteUnseenReconciled();
      return counts;
    },
    staleTime: 60 * 1000,
    // A badge mount reads the cache: each recount can drop a delta that arrives during the read.
    refetchOnMount: false,
    refetchOnWindowFocus: true,
  });
