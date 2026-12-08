import type { QueryClient, QueryKey } from '@tanstack/react-query';
import type { ChannelEntityType } from 'shared';
import { getEntityQueryKeys } from '~/query/basic/entity-query-registry';
import { isQueued } from '~/query/offline/mutation-queue';
import { queuedUpdateOf } from '~/query/offline/mutation-variables';

/** A parked update goes and never replays after the delete; an active update stays queued, ahead of the delete. */
export function removePendingMutations(queryClient: QueryClient, updateKey: QueryKey, ids: string[]): void {
  const idSet = new Set(ids);
  const mutationCache = queryClient.getMutationCache();
  for (const mutation of mutationCache.findAll({ mutationKey: updateKey, predicate: isQueued })) {
    const id = queuedUpdateOf(mutation.state.variables)?.id;
    if (id && idSet.has(id)) mutationCache.remove(mutation);
  }
}

/** Marks queries under `queryKey`; refetches active ones after the settling mutation unless a sibling is pending. */
export function invalidateIfLastMutation(queryClient: QueryClient, mutationKey: QueryKey, queryKey: QueryKey): void {
  const mutationCache = queryClient.getMutationCache();
  // In `onSettled` the settling mutation still counts as pending: a second pending mutation is a sibling.
  const [settling, sibling] = mutationCache.findAll({ mutationKey, status: 'pending' });
  queryClient.invalidateQueries({ queryKey, refetchType: 'none' });
  if (sibling) return;
  const refetch = () => queryClient.refetchQueries({ queryKey, type: 'active' });
  if (!settling) {
    refetch();
    return;
  }

  // A list read started while the settling mutation counts as pending keeps the cached rows (`keepPendingRows`).
  const unsubscribe = mutationCache.subscribe(({ type, mutation }) => {
    if (mutation !== settling || (type !== 'removed' && settling.state.status === 'pending')) return;
    unsubscribe();
    refetch();
  });
}

export function invalidateOnMembershipChange(
  queryClient: QueryClient,
  entityType: ChannelEntityType,
  entityId: string,
  organizationId?: string,
): void {
  const keys = getEntityQueryKeys(entityType);
  queryClient.invalidateQueries({ queryKey: keys.detail.byId(entityId) });
  queryClient.invalidateQueries({ queryKey: keys.list.base });

  if (organizationId && organizationId !== entityId) {
    const orgKeys = getEntityQueryKeys('organization');
    queryClient.invalidateQueries({ queryKey: orgKeys.detail.byId(organizationId) });
  }
}
