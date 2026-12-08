import type { MutationFilters, QueryClient, QueryKey } from '@tanstack/react-query';
import type { ProductEntityType } from 'shared';
import { queryClient } from '~/query/query-client';
import { queuedUpdateOf, rowIdsOf } from '~/query/writes/mutation-variables';

/** Minimal shape of a mutation's observable state; avoids depending on the generic Mutation type. */
type MutationLike = { state: { status: string; isPaused: boolean; failureCount: number; submittedAt: number } };

/** Queued offline awaiting reconnect. A queued mutation whose attempt failed may have committed before its response was lost. */
export const isQueued = (mutation: MutationLike): boolean => mutation.state.status === 'pending' && mutation.state.isPaused;

/**
 * Queued before its first attempt: its request never left the device, and it is the only create a delete may cancel.
 * Under `offlineFirst` the first attempt runs even offline: this is a mutation waiting behind another of its scope.
 */
export const isUnsent = (mutation: MutationLike): boolean => isQueued(mutation) && mutation.state.failureCount === 0;

/** Started at or after `since` (epoch ms) and succeeded: a list read that began at `since` may predate the row this write stored. */
export const succeededSince = (mutation: MutationLike, since: number): boolean =>
  mutation.state.status === 'success' && mutation.state.submittedAt >= since;

/**
 * The ids of the rows held by the entity type's mutations, under any key they start, that match `filters`, such as `{ status: 'pending' }`.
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

/** Removes the queued updates of rows a delete removes: they cannot replay after it. An update in flight stays, and the delete runs behind it. */
export function removeQueuedUpdates(updateKey: QueryKey, ids: string[]): void {
  const idSet = new Set(ids);
  const mutationCache = queryClient.getMutationCache();
  for (const mutation of mutationCache.findAll({ mutationKey: updateKey, predicate: isQueued })) {
    const id = queuedUpdateOf(mutation.state.variables)?.id;
    if (id && idSet.has(id)) mutationCache.remove(mutation);
  }
}

/**
 * Marks the queries under `queryKey` for a refetch, and refetches the active ones only once the settling mutation is the
 * last of `mutationKey` and has left the pending set: a refetch while a sibling is pending would replace its optimistic
 * rows, and a sibling that settles without a refetch leaves the mark for the next open or background fill.
 * @see https://tkdodo.eu/blog/concurrent-optimistic-updates-in-react-query
 */
export function invalidateIfLastMutation(mutationKey: QueryKey, queryKey: QueryKey): void {
  const mutationCache = queryClient.getMutationCache();
  // onSettled still counts the settling mutation, so a second pending one is a sibling.
  const [settling, sibling] = mutationCache.findAll({ mutationKey, status: 'pending' });
  queryClient.invalidateQueries({ queryKey, refetchType: 'none' });
  if (sibling) return;
  const refetch = () => queryClient.refetchQueries({ queryKey, type: 'active' });
  if (!settling) {
    refetch();
    return;
  }

  // A list read started while the settling mutation counts as pending keeps its rows as cached (`keepPendingRows`).
  const unsubscribe = mutationCache.subscribe(({ type, mutation }) => {
    if (mutation !== settling || (type !== 'removed' && settling.state.status === 'pending')) return;
    unsubscribe();
    refetch();
  });
}
