import { useState } from 'react';
import type { ApiError } from '~/lib/api';

let mountedReads = 0;

/**
 * The key and options of a visitor's read under a share, for the component that mounts it. The key holds no share code
 * and is new for each mount: the page mounts its view afresh for another code. The read stays out of the persister and
 * leaves the cache once the component unmounts, and a 404 is the view's own "opens nothing" state, never a toast.
 */
export function useVisitorQueryOptions(name: string) {
  const [mount] = useState(() => ++mountedReads);

  return {
    queryKey: ['share', mount, name] as const,
    gcTime: 0,
    retry: false,
    meta: { persist: false, suppressGlobalErrorToast: ({ status }: ApiError) => status === 404 },
  };
}
