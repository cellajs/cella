import { ApiError, gatewayStatuses, isNetworkError, isRateLimited } from '~/lib/api';
import { reportNetworkFailure } from '~/query/offline/connectivity';
import { hasStx, isReplayed } from '~/query/offline/mutation-variables';

/** Sized to outlast connectivity probing and reach a TanStack offline boundary, which pauses and persists the mutation before the budget settles. */
const maxNetworkRetries = 3;

/** Retries only connectivity failures, so offline-first mutations enter the persisted queue. TanStack starts `failureCount` at zero. */
export const mutationRetry = (failureCount: number, error: unknown): boolean => isNetworkError(error) && failureCount < maxNetworkRetries;

/**
 * {@link mutationRetry} for one mutation, whose variables it reads at each failure. A sync write retries a network failure
 * with no count: the server applies it once by its ids, and the failure may have lost the answer to a write it applied,
 * which settling would report as failed. A replay a gateway answers, as during a deploy, retries with no count too and
 * starts the probe, which pauses it offline while the API is unreachable. A replay the rate limiter refuses retries with
 * no count after the wait the server names: settling would roll back an edit made offline. Each waits on
 * {@link mutationRetryDelay}, stored as it runs; a server error of any other kind settles the mutation.
 */
export function replayRetry(variablesOf: () => unknown) {
  return (failureCount: number, error: unknown): boolean => {
    const variables = variablesOf();
    if (isNetworkError(error) && hasStx(variables)) return true;
    if (isRateLimited(error) && isReplayed(variables)) return true;
    const gatewayAnswer = error instanceof ApiError && gatewayStatuses.has(error.status);
    if (!gatewayAnswer || !isReplayed(variables)) return mutationRetry(failureCount, error);
    void reportNetworkFailure();
    return true;
  };
}

/** The wait before a mutation's next try: the `retryAfter` a rate limit names, else query-core's capped backoff. */
export const mutationRetryDelay = (failureCount: number, error: unknown): number => {
  const retryAfterSeconds = error instanceof ApiError && error.status === 429 ? Number(error.retryAfter) : Number.NaN;
  return retryAfterSeconds > 0 ? retryAfterSeconds * 1000 : Math.min(1000 * 2 ** failureCount, 30_000);
};
