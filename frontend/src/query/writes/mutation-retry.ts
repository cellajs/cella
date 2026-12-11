// review status:unreviewed

import type { Mutation, QueryClient } from '@tanstack/react-query';
import { ApiError, gatewayStatuses, isNetworkError, isRateLimited, isUpdateRequired } from '~/lib/api';
import { reportNetworkFailure } from '~/query/connectivity';
import { hasStx, isReplayed } from '~/query/writes/mutation-variables';

/** Outlasts the connectivity probe: the mutation pauses offline and is persisted before the retries run out. */
const maxNetworkRetries = 3;

/** Retries only network failures, for offline-first mutations to enter the persisted queue. */
export const mutationRetry = (failureCount: number, error: unknown): boolean => isNetworkError(error) && failureCount < maxNetworkRetries;

/**
 * A sync write retries a network failure with no count: the lost answer may belong to a write the server applied.
 * A replay a gateway or the rate limiter refuses retries with no count: settling would roll back an offline edit.
 */
export function replayRetry(variablesOf: () => unknown) {
  return (failureCount: number, error: unknown): boolean => {
    const variables = variablesOf();
    if (isNetworkError(error) && hasStx(variables)) return true;
    // A sync write the API of another release cannot read waits for this page's update: settling would roll the edit back.
    if (isUpdateRequired(error) && hasStx(variables)) return true;
    if (isRateLimited(error) && isReplayed(variables)) return true;
    const gatewayAnswer = error instanceof ApiError && gatewayStatuses.has(error.status);
    if (!gatewayAnswer || !isReplayed(variables)) return mutationRetry(failureCount, error);
    void reportNetworkFailure();
    return true;
  };
}

/**
 * Resolves once a pending write waits for this page's update: the API of another release refused it, or the write its scope sends first.
 * The write is stored and replays after the reload. Never resolves for a write that settles first.
 */
export function untilHeldForUpdate<TData, TError, TVariables, TContext>(
  queryClient: QueryClient,
  mutation: Mutation<TData, TError, TVariables, TContext>,
): Promise<void> {
  const cache = queryClient.getMutationCache();
  const scopeId = mutation.options.scope?.id;
  const isHeld = () =>
    cache
      .findAll({ status: 'pending' })
      .some(
        (other) =>
          isUpdateRequired(other.state.failureReason) &&
          (other.mutationId === mutation.mutationId || (!!scopeId && other.options.scope?.id === scopeId)),
      );
  return new Promise((resolve) => {
    const unsubscribe = cache.subscribe(() => {
      if (mutation.state.status !== 'pending') return unsubscribe();
      if (!isHeld()) return;
      unsubscribe();
      resolve();
    });
  });
}

/** The wait before a mutation's next try: the `retryAfter` a rate limit names, else query-core's capped backoff. */
export const mutationRetryDelay = (failureCount: number, error: unknown): number => {
  const retryAfterSeconds = error instanceof ApiError && error.status === 429 ? Number(error.retryAfter) : Number.NaN;
  return retryAfterSeconds > 0 ? retryAfterSeconds * 1000 : Math.min(1000 * 2 ** failureCount, 30_000);
};
