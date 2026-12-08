import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { queryClient } from '~/query/query-client';

/** The query client of a boot that keeps nothing, in memory alone: no persisted cache, and none of the services that work from one. */
export function MemoryQueryProvider({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
