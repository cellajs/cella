// review status:unreviewed

import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { queryClient } from '~/query/query-client';

/** For a boot that keeps nothing: no persisted cache and none of the services built on it. */
export function MemoryQueryProvider({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
