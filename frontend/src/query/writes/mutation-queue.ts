// review:unreviewed

import type { MutationFilters, MutationScope, QueryClient, QueryKey } from '@tanstack/react-query';
import type { ProductEntityType } from 'shared';
import { isUpdateRequired } from '~/lib/api';
import { queryClient } from '~/query/query-client';
import { queuedUpdateOf, rowIdsOf } from '~/query/writes/mutation-variables';

/**
 * Every sync write of a browser tab goes in this one queue, in the order the writes were made: a row a write names is stored before it.
 * A `mutationFn` in it never waits for another sync write, which would wait behind it.
 */
export const syncWriteScope: MutationScope = { id: 'sync-writes' };

/** Avoids depending on the generic `Mutation` type. */
interface MutationLike {
  state: { status: string; isPaused: boolean; failureCount: number; submittedAt: number };
}

/** Paused until reconnect; a queued mutation whose attempt failed may already have committed. */
export const isQueued = (mutation: MutationLike): boolean => mutation.state.status === 'pending' && mutation.state.isPaused;

/** An unsent create is the only create a delete may cancel: its request never left the device. */
export const isUnsent = (mutation: MutationLike): boolean => isQueued(mutation) && mutation.state.failureCount === 0;

/** A paused write, or one held for this update, whose key has mutation defaults: it is stored and a reload restores it with its `mutationFn`. */
export const replaysAfterReload: NonNullable<MutationFilters['predicate']> = ({ state, options }) =>
  (state.isPaused || isUpdateRequired(state.failureReason)) &&
  !!options.mutationKey &&
  !!queryClient.getMutationDefaults(options.mutationKey).mutationFn;

/** A list fetch that began at `since` (epoch ms) may predate the row such a write stored. */
export const succeededSince = (mutation: MutationLike, since: number): boolean =>
  mutation.state.status === 'success' && mutation.state.submittedAt >= since;

/**
 * The ids of the rows held by the entity type's mutations, under any key they start, that match `filters`.
 * @param idsOf - Reads a mutation's rows from its variables; `deletedIdsOf` keeps a delete's only.
 */
export function rowIdsOfMutations(
  client: QueryClient,
  entityType: ProductEntityType,
  filters: MutationFilters,
  idsOf: (variables: unknown) => string[] = rowIdsOf,
): Set<string> {
  const mutations = client.getMutationCache().findAll({ ...filters, mutationKey: [entityType] });
  return new Set(mutations.flatMap((mutation) => idsOf(mutation.state.variables)));
}

/**
 * Queued updates of deleted rows cannot replay after the delete; an update in flight stays and runs first.
 * @param mutationKey - A product's `update` key, or its `all` key for every queued write of one row: a publish or a move too.
 */
export function removeQueuedUpdates(mutationKey: QueryKey, ids: string[]): void {
  const idSet = new Set(ids);
  const mutationCache = queryClient.getMutationCache();
  for (const mutation of mutationCache.findAll({ mutationKey, predicate: isQueued })) {
    const id = queuedUpdateOf(mutation.state.variables)?.id;
    if (id && idSet.has(id)) mutationCache.remove(mutation);
  }
}

/**
 * Invalidates queries under `queryKey` and refetches the active ones once no mutation under `mutationKey` is pending.
 * A list fetch keeps the cached rows of a pending mutation (`keepPendingRows`), and the settling one counts as pending in `onSettled`.
 */
export function invalidateIfLastMutation(mutationKey: QueryKey, queryKey: QueryKey): void {
  const mutationCache = queryClient.getMutationCache();
  void queryClient.invalidateQueries({ queryKey, refetchType: 'none' });
  const refetchOnceIdle = () => {
    if (mutationCache.find({ mutationKey, exact: false, status: 'pending' })) return false;
    // Several mutations may have waited for this moment: a fetch one of them started answers the others.
    void queryClient.refetchQueries({ queryKey, type: 'active', predicate: ({ state }) => state.isInvalidated }, { cancelRefetch: false });
    return true;
  };
  if (refetchOnceIdle()) return;
  const unsubscribe = mutationCache.subscribe(() => {
    if (refetchOnceIdle()) unsubscribe();
  });
}
