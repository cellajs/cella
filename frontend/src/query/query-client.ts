// review:unreviewed

import { MutationCache, onlineManager, QueryCache, QueryClient } from '@tanstack/react-query';
import { isRecord } from 'shared/utils/as-record';
import { ApiError, type NetworkError } from '~/lib/api';
import { onReadsRateLimited } from '~/lib/rate-limits';
import { productTypeOf } from '~/query/lists/create-query-keys';
import type { QueryMeta } from '~/query/query-meta';
import { mutationRetry, replayRetry, retryDelayMs } from '~/query/writes/mutation-retry';
import { reportReplacedFields } from '~/query/writes/replaced-fields';

// A static import closes a cycle through on-error and end-session: HMR re-evaluation hits a TDZ error on `onError`.
const handleError = (error: ApiError | NetworkError, meta: QueryMeta | undefined) =>
  import('~/query/on-error')
    .then(({ onError }) => onError(error, meta))
    .catch((loadError) => console.error('[QueryClient] Error handler failed:', loadError));

// While the API's read rate limit is spent, reads wait in the client without failing: this made-up 429 toasts the wait.
onReadsRateLimited((waitMs) => {
  const refusal = new ApiError({ status: 429, type: 'too_many_requests', severity: 'warn', retryAfter: Math.ceil(waitMs / 1000) });
  void handleError(refusal, undefined);
});

export const defaultStaleTime = 30 * 1000;
/** Cached data never goes stale by age while offline. */
const offlineStaleTime = Number.POSITIVE_INFINITY;
const defaultGcTime = 7 * 24 * 60 * 60 * 1000;

function flagReplay(variables: unknown): void {
  if (isRecord(variables) && isRecord(variables.stx)) variables.stx.replayed = true;
}

/**
 * A replay is arbitrated by intent time and retried through a gateway's outage.
 * An edit that waits online behind another of its scope stays unflagged: the server orders it by arrival.
 */
function flagReplays(client: QueryClient): void {
  client.getMutationCache().subscribe((event) => {
    if (event.type !== 'added' && event.type !== 'updated') return;
    if (event.mutation.state.isPaused && (event.type === 'added' || !onlineManager.isOnline())) flagReplay(event.mutation.state.variables);
  });
}

/** Swaps the default retry for `replayRetry`, which reads the variables query-core never passes to `retry`. */
function retryReplays(client: QueryClient): void {
  client.getMutationCache().subscribe((event) => {
    if (event.type !== 'added' || event.mutation.options.retry !== mutationRetry) return;
    const { mutation } = event;
    mutation.setOptions({ ...mutation.options, retry: replayRetry(() => mutation.state.variables) });
  });
}

/** Kept across HMR: the cache survives a module update. */
export const queryClient: QueryClient =
  import.meta.hot?.data?.queryClient ??
  new QueryClient({
    mutationCache: new MutationCache({
      onError: (error, _variables, _onMutateResult, mutation) => handleError(error, mutation.meta),
      onSuccess: (data, _variables, _onMutateResult, mutation) => reportReplacedFields(mutation, data),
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
        // A connectivity failure persists for replay; a server error toasts and rolls back at once, without a retry.
        networkMode: 'offlineFirst',
        retry: mutationRetry,
        retryDelay: retryDelayMs,
      },
    },
  });

/** Back online, product lists are left to the sync engine: its catchup fetches what a dropped stream missed. */
function applyOnlineState(online: boolean): void {
  console.info(`[Offline] Network: ${online ? 'online' : 'offline'}`);
  if (online) {
    void queryClient.invalidateQueries({ refetchType: 'active', predicate: ({ queryKey }) => !productTypeOf(queryKey) });
    return;
  }
  for (const { state } of queryClient.getMutationCache().getAll()) if (state.isPaused) flagReplay(state.variables);
}

// Subscribed once per page load; the HMR-preserved client keeps its subscription.
if (!import.meta.hot?.data?.listenersAttached) {
  flagReplays(queryClient);
  retryReplays(queryClient);
  onlineManager.subscribe(applyOnlineState);
  // `onlineManager` starts online before any browser event: seed it with what the browser reports now.
  onlineManager.setOnline(navigator.onLine);
}

// Dev only: Vite passes `hot.data` to the next evaluation of this module, which reads both values above.
if (import.meta.hot) {
  import.meta.hot.data.queryClient = queryClient;
  import.meta.hot.data.listenersAttached = true;
}
