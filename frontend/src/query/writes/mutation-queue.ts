// review:unreviewed

import type { MutationFilters, QueryClient, QueryKey } from '@tanstack/react-query';
import type { ProductEntityType } from 'shared';
import { isUpdateRequired } from '~/lib/api';
import { queryClient } from '~/query/query-client';
import { queuedUpdateOf, rowIdsOf } from '~/query/writes/mutation-variables';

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

/** Whether a mutation of the entity type, under any key it starts, holds this row and matches `filters`. */
export const hasMutationOfRow = (client: QueryClient, entityType: ProductEntityType, entityId: string, filters: MutationFilters): boolean =>
  rowIdsOfMutations(client, entityType, filters).has(entityId);

/** Queued updates of deleted rows cannot replay after the delete; an update in flight stays and runs first. */
export function removeQueuedUpdates(updateKey: QueryKey, ids: string[]): void {
  const idSet = new Set(ids);
  const mutationCache = queryClient.getMutationCache();
  for (const mutation of mutationCache.findAll({ mutationKey: updateKey, predicate: isQueued })) {
    const id = queuedUpdateOf(mutation.state.variables)?.id;
    if (id && idSet.has(id)) mutationCache.remove(mutation);
  }
}

/** Invalidates queries under `queryKey`; refetches active ones after the settling mutation unless a sibling is pending. */
export function invalidateIfLastMutation(mutationKey: QueryKey, queryKey: QueryKey): void {
  const mutationCache = queryClient.getMutationCache();
  // In `onSettled` the settling mutation still counts as pending: a second pending mutation is a sibling.
  const [settling, sibling] = mutationCache.findAll({ mutationKey, status: 'pending' });
  void queryClient.invalidateQueries({ queryKey, refetchType: 'none' });
  if (sibling) return;
  const refetch = () => queryClient.refetchQueries({ queryKey, type: 'active' });
  if (!settling) {
    void refetch();
    return;
  }

  // A list fetch started while the settling mutation counts as pending keeps the cached rows (`keepPendingRows`).
  const unsubscribe = mutationCache.subscribe(({ type, mutation }) => {
    if (mutation !== settling || (type !== 'removed' && settling.state.status === 'pending')) return;
    unsubscribe();
    void refetch();
  });
}
