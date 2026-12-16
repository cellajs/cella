// review:unreviewed

import type { Mutation, QueryClient } from '@tanstack/react-query';
import { ApiError, isGatewayError, isNetworkError, isTransient, isUpdateRequired } from '~/lib/api';
import { reportNetworkFailure } from '~/lib/connectivity';
import { hasStx } from '~/query/writes/mutation-variables';

/** Outlasts the connectivity probe: the mutation pauses offline and is persisted before the retries run out. */
const maxNetworkRetries = 3;

/** Retries only network failures, for offline-first mutations to enter the persisted queue. */
export const mutationRetry = (failureCount: number, error: unknown): boolean => isNetworkError(error) && failureCount < maxNetworkRetries;

/**
 * Whether the error leaves a write undecided: no answer came, the API was down or busy, it runs another release, or
 * the database put another write first. Every other answer is final.
 */
export const isUndecided = (error: unknown): boolean =>
  isTransient(error) || isUpdateRequired(error) || (error instanceof ApiError && error.type === 'write_conflict');

/** A sync write is sent until the server decides it, with no count: settling an undecided one would roll its edit back. */
export function syncWriteRetry(variablesOf: () => unknown) {
  return (failureCount: number, error: unknown): boolean => {
    if (!hasStx(variablesOf())) return mutationRetry(failureCount, error);
    if (isGatewayError(error)) void reportNetworkFailure();
    return isUndecided(error);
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

/** The wait before the next try, in ms: the `retryAfter` a rate limit names, else query-core's capped backoff. */
export const retryDelayMs = (failureCount: number, error: unknown): number => {
  const retryAfterSeconds = error instanceof ApiError && error.status === 429 ? Number(error.retryAfter) : Number.NaN;
  return retryAfterSeconds > 0 ? retryAfterSeconds * 1000 : Math.min(1000 * 2 ** failureCount, 30_000);
};
