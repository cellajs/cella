// review:unreviewed

import { queryOptions } from '@tanstack/react-query';
import { getPublicCounts } from 'sdk';
import { hierarchy, recordFromKeys } from 'shared';

// The counted types: users and channel types, as the response lists them.
const zeroCounts = recordFromKeys(['user', ...hierarchy.channelTypes], () => 0);

export const publicCountsQueryOptions = () =>
  queryOptions({
    queryKey: ['marketing', 'public-counts'],
    queryFn: ({ signal }) => getPublicCounts({ signal }),
    // Zeros as placeholder: initialData would enter the cache as fresh data, and no mount within the stale time would fetch.
    placeholderData: (prev) => prev ?? zeroCounts,
  });
