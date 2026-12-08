import { onlineManager, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { cacheRemove, removeDetailQueriesById } from '~/query/basic/cache-mutations';
import type { ProductKeys } from '~/query/basic/create-query-keys';
import { removePendingMutations } from '~/query/basic/invalidation-helpers';
import { isUnsent } from '~/query/offline/mutation-queue';
import { createRowsOf } from '~/query/offline/mutation-variables';

/**
 * Cancels each unsent create whose every row is deleted, offline only: its request never left the device, so the
 * rows end here. A create that holds a row to keep, one that was attempted, and any create online is sent, and the
 * delete follows it.
 * @returns The ids of the rows whose create was cancelled.
 */
function cancelUnsentCreates(queryClient: QueryClient, createMutationKey: readonly unknown[], ids: string[]): string[] {
  if (onlineManager.isOnline()) return [];

  const deleted = new Set(ids);
  const cancelled: string[] = [];
  const mutationCache = queryClient.getMutationCache();
  for (const mutation of mutationCache.findAll({ mutationKey: createMutationKey, predicate: isUnsent })) {
    const rowIds = createRowsOf(mutation.state.variables).flatMap((row) => (typeof row.id === 'string' ? [row.id] : []));
    if (rowIds.length === 0 || !rowIds.every((id) => deleted.has(id))) continue;
    cancelled.push(...rowIds);
    mutationCache.remove(mutation);
  }
  return cancelled;
}

/**
 * A product delete's variables, built as the delete is made. A row whose create never left the device
 * (`cancelUnsentCreates`) has that create and its queued updates cancelled, and leaves the list under `listKey` and
 * the detail cache here without a request. The other rows become the variables through `toVariables`.
 * @returns Null when no row is left to delete on the server.
 */
export function prepareProductDelete<TRow extends { id: string }, TVars>(
  queryClient: QueryClient,
  keys: ProductKeys,
  listKey: QueryKey,
  rows: TRow[],
  toVariables: (rows: TRow[]) => TVars,
): TVars | null {
  const rowIds = rows.map(({ id }) => id);
  const cancelled = new Set(cancelUnsentCreates(queryClient, keys.create, rowIds));

  if (cancelled.size > 0) {
    const localOnly = rows.filter((row) => cancelled.has(row.id));
    const localOnlyIds = localOnly.map(({ id }) => id);
    removePendingMutations(queryClient, keys.update, localOnlyIds);
    cacheRemove(listKey, localOnly);
    removeDetailQueriesById(queryClient, keys.detail.base, localOnlyIds);
  }

  const remaining = rows.filter((row) => !cancelled.has(row.id));
  return remaining.length === 0 ? null : toVariables(remaining);
}
