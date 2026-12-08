import { ApiError, gatewayStatuses } from '~/lib/api';
import { reportNetworkFailure } from '~/query/offline/connectivity';
import { hasStx, isReplayed } from '~/query/offline/mutation-variables';

/** True for a fetch with no HTTP response; never for an `ApiError`, whose handlers run without network retries. */
export function isNetworkError(error: unknown): boolean {
  if (error instanceof ApiError) return false;
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  return (
    message.includes('failed to fetch') || // Chrome, Edge
    message.includes('load failed') || // Safari
    message.includes('network connection was lost') || // Safari on iOS
    message.includes('internet connection appears to be offline') || // Safari on iOS
    message.includes('networkerror') // Firefox
  );
}

/** Outlasts the connectivity probe: the mutation pauses offline and is persisted before the retries run out. */
const maxNetworkRetries = 3;

/** Retries only network failures, for offline-first mutations to enter the persisted queue. */
export const mutationRetry = (failureCount: number, error: unknown): boolean => isNetworkError(error) && failureCount < maxNetworkRetries;

/**
 * A sync write retries every network failure: the server applies it once, and the failure may hide an applied write.
 * A replay answered by a gateway, e.g. during a deploy, retries too: the probe it starts pauses it offline.
 */
export function replayRetry(variablesOf: () => unknown) {
  return (failureCount: number, error: unknown): boolean => {
    const variables = variablesOf();
    if (isNetworkError(error) && hasStx(variables)) return true;
    const gatewayAnswer = error instanceof ApiError && gatewayStatuses.has(error.status);
    if (!gatewayAnswer || !isReplayed(variables)) return mutationRetry(failureCount, error);
    void reportNetworkFailure();
    return true;
  };
}
