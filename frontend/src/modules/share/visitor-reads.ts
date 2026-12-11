// review status:unreviewed

import { useState } from 'react';
import type { ApiError } from '~/lib/api';

/**
 * The read stays out of the persister and leaves the cache on unmount; a 404 never toasts.
 * The key holds no share code and is new per mount: the page mounts its view afresh for each code.
 */
export function useVisitorQueryOptions(name: string) {
  const [mount] = useState(() => crypto.randomUUID());

  return {
    queryKey: ['share', mount, name] as const,
    gcTime: 0,
    retry: false,
    meta: { persist: false, suppressGlobalErrorToast: ({ status }: ApiError) => status === 404 },
  };
}
