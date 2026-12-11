// review status:unreviewed

import { useQuery } from '@tanstack/react-query';
import { unseenCountsQueryOptions } from '~/modules/seen/query';

export const sumUnseenCounts = (raw: Record<string, Record<string, number>>, channelIds: string[]) => {
  let total = 0;
  for (const id of channelIds) for (const count of Object.values(raw[id] ?? {})) total += count;
  return total;
};

/** `select` limits re-renders to changes in the summed count. */
export function useUnseenCount(channelIds: string[]) {
  const { data } = useQuery({
    ...unseenCountsQueryOptions(),
    select: (raw) => sumUnseenCounts(raw, channelIds),
  });

  return data ?? 0;
}
