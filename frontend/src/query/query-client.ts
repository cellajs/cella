// review:unreviewed

import { MutationCache, onlineManager, QueryCache, QueryClient } from '@tanstack/react-query';
import { ApiError, type NetworkError } from '~/lib/api';
import { onReadsRateLimited } from '~/lib/rate-limits';
import { productTypeOf } from '~/query/lists/create-query-keys';
import type { QueryMeta } from '~/query/query-meta';
import { retryDelayMs } from '~/query/writes/mutation-retry';

// A static import closes a cycle through on-error and end-session: HMR re-evaluation hits a TDZ error on `onError`.
const handleError = (error: ApiError | NetworkError, meta: QueryMeta | undefined, fromMutation = false) =>
  import('~/query/on-error')
    .then(({ onError }) => onError(error, meta, fromMutation))
    .catch((loadError) => console.error('[QueryClient] Error handler failed:', loadError));

// While the API's read rate limit is spent, reads wait in the client without failing: this made-up 429 toasts the wait.
onReadsRateLimited((waitMs) => {
  const rejection = new ApiError({ status: 429, type: 'too_many_requests', severity: 'warn', retryAfter: Math.ceil(waitMs / 1000) });
  void handleError(rejection, undefined);
});

export const defaultStaleTime = 30 * 1000;
/** Cached data never goes stale by age while offline. */
const offlineStaleTime = Number.POSITIVE_INFINITY;
const defaultGcTime = 7 * 24 * 60 * 60 * 1000;

/** Kept across HMR: the cache survives a module update. */
export const queryClient: QueryClient =
  import.meta.hot?.data?.queryClient ??
  new QueryClient({
    mutationCache: new MutationCache({
      onError: (error, _variables, _onMutateResult, mutation) => handleError(error, mutation.meta, true),
    }),
    queryCache: new QueryCache({
      onError: (error, query) => handleError(error, query.meta),
    }),
    defaultOptions: {
      queries: {
        networkMode: 'offlineFirst',
        gcTime: defaultGcTime,
        staleTime: () => (onlineManager.isOnline() ? defaultStaleTime : offlineStaleTime),

        refetchOnWindowFocus: false,
        refetchOnReconnect: true,

        retry: false,
      },
      mutations: {
        // Sent once: a write without a response may still run on the server. A sync write sets its own retry.
        networkMode: 'offlineFirst',
        retry: false,
        retryDelay: retryDelayMs,
      },
    },
  });

/** Back online, product lists are left to the sync engine: its catchup fetches what a dropped stream missed. */
function applyOnlineState(online: boolean): void {
  console.info(`[Offline] Network: ${online ? 'online' : 'offline'}`);
  if (online) void queryClient.invalidateQueries({ refetchType: 'active', predicate: ({ queryKey }) => !productTypeOf(queryKey) });
}

// Subscribed once per page load; the HMR-preserved client keeps its subscription.
if (!import.meta.hot?.data?.listenersAttached) {
  onlineManager.subscribe(applyOnlineState);
  // `onlineManager` starts online before any browser event: prime it with what the browser reports now.
  onlineManager.setOnline(navigator.onLine);
}

// Dev only: Vite passes `hot.data` to the next evaluation of this module, which reads both values above.
if (import.meta.hot) {
  import.meta.hot.data.queryClient = queryClient;
  import.meta.hot.data.listenersAttached = true;
}
