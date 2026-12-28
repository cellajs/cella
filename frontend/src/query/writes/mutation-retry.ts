// review:unreviewed

import type { Mutation, QueryClient } from '@tanstack/react-query';
import { ApiError, isGatewayError, isNetworkError, isTransient, isUpdateRequired } from '~/lib/api';
import { reportNetworkFailure } from '~/lib/connectivity';

/** Outlasts the connectivity probe: the mutation pauses offline and is persisted before the retries run out. */
const maxNetworkRetries = 3;

/** Retries only network failures, for offline-first mutations to enter the persisted queue. */
export const mutationRetry = (failureCount: number, error: unknown): boolean => isNetworkError(error) && failureCount < maxNetworkRetries;

/** True when the write outcome is undecided (transient failure, release mismatch, or DB write conflict). */
export const isUndecided = (error: unknown): boolean =>
  isTransient(error) || isUpdateRequired(error) || (error instanceof ApiError && error.type === 'write_conflict');

/** Retries a sync write past any count while undecided: its optimistic edit is not rolled back before the server decides. */
export function syncWriteRetry(_failureCount: number, error: unknown): boolean {
  if (isGatewayError(error)) void reportNetworkFailure();
  return isUndecided(error);
}

/** Resolves when a pending write (or an earlier write in its scope) is held for a release update; never resolves if settled first. */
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

/** Retry backoff in ms: uses 429 `retryAfter` when present, else exponential backoff capped at 30 s. */
export const retryDelayMs = (failureCount: number, error: unknown): number => {
  const retryAfterSeconds = error instanceof ApiError && error.status === 429 ? Number(error.retryAfter) : Number.NaN;
  return retryAfterSeconds > 0 ? retryAfterSeconds * 1000 : Math.min(1000 * 2 ** failureCount, 30_000);
};
