// review:unreviewed

import { useState } from 'react';
import { inPlaceErrorMeta } from '~/query/query-meta';

/**
 * The read stays out of the persister and leaves the cache on unmount; its view shows a failure in place.
 * The key holds no link code and is new per mount: the page mounts its view afresh for each code.
 */
export function useVisitorQueryOptions(name: string) {
  const [mount] = useState(() => crypto.randomUUID());

  return {
    queryKey: ['share', mount, name] as const,
    gcTime: 0,
    retry: false,
    meta: inPlaceErrorMeta({ persist: false }),
  };
}
