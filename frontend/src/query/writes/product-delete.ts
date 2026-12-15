// review:unreviewed

import { onlineManager, type QueryKey, type UseMutationOptions } from '@tanstack/react-query';
import i18n from 'i18next';
import type { ProductEntityType } from 'shared';
import type { ApiError } from '~/lib/api';
import { toaster } from '~/modules/common/toaster/toaster';
import { cacheRemove, removeDetailQueriesById } from '~/query/lists/cache-mutations';
import type { EntityKeys } from '~/query/lists/create-query-keys';
import { invalidateEmbeddingHosts, patchEmbeddingHostsOf } from '~/query/lists/embedding-hosts';
import { getEntityQueryKeys } from '~/query/lists/entity-query-registry';
import type { RowBase } from '~/query/lists/types';
import { writeRows } from '~/query/lists/write-rows';
import { queryClient } from '~/query/query-client';
import type { QueryOrgContext } from '~/query/types';
import { invalidateIfLastMutation, isUnsent, removeQueuedUpdates } from '~/query/writes/mutation-queue';
import { createRowsOf, type DeleteVariables } from '~/query/writes/mutation-variables';
import { createResourceError } from '~/query/writes/resource-error';
import { createStxForDelete } from '~/query/writes/stx';

interface ProductRow extends RowBase {
  entityType: ProductEntityType;
  organizationId: string;
}

/** What a delete request answers: the ids of the rows the server refused, if any. */
type DeleteAnswer = { refusedIds?: string[] } | undefined;

interface ProductDeleteConfig<TVars, TAnswer> {
  keys: EntityKeys & { all: [ProductEntityType] };
  send: (variables: TVars) => Promise<TAnswer>;
  /** The organization's list across homes, which a row put back enters besides its home list (`writeRows`). */
  spanningList?: (organizationId: string) => QueryKey;
}

/**
 * Offline, cancels an unsent create whose every row is deleted; any other create is sent and the delete follows.
 * @returns The ids of the rows whose create was cancelled.
 */
function cancelUnsentCreates(createMutationKey: readonly unknown[], ids: string[]): string[] {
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

/** @public */
export function removeDeletedRows(entityType: ProductEntityType, organizationId: string, rows: RowBase[]): void {
  if (rows.length === 0) return;
  const keys = getEntityQueryKeys(entityType);
  const ids = rows.map(({ id }) => id);
  removeQueuedUpdates(keys.update, ids);
  cacheRemove(keys.list.org(organizationId), rows);
  removeDetailQueriesById(keys.detail.base, ids);
  patchEmbeddingHostsOf(entityType, ids, 'remove');
}

/**
 * Propagation cannot put an embedded copy back: the hosts read again.
 * @public
 */
export function restoreDeletedRows(entityType: ProductEntityType, organizationId: string, rows: ProductRow[], spanningList?: QueryKey): void {
  if (rows.length) writeRows(rows, spanningList);
  invalidateEmbeddingHosts(entityType, organizationId);
}

/** A product's delete mutation for its live hook and its offline-replay defaults, composed of the two steps above. */
export function productDeleteOptions<TVars extends DeleteVariables<ProductRow>, TAnswer extends DeleteAnswer>({
  keys,
  send,
  spanningList,
}: ProductDeleteConfig<TVars, TAnswer>): UseMutationOptions<TAnswer, ApiError, TVars, { deleted: TVars['rows'] }> {
  const [entityType] = keys.all;
  const handleError = createResourceError(entityType);

  return {
    mutationKey: keys.delete,
    scope: { id: entityType },
    mutationFn: send,
    meta: { suppressGlobalErrorToast: true },
    onMutate: ({ organizationId, rows }) => {
      removeDeletedRows(entityType, organizationId, rows);
      return { deleted: rows };
    },
    onError: (error, { organizationId }, context) => {
      handleError('delete', error);
      restoreDeletedRows(entityType, organizationId, context?.deleted ?? [], spanningList?.(organizationId));
    },
    onSuccess: (answer, { organizationId, rows }) => {
      const rejected = new Set(answer?.refusedIds);
      // A replayed create or a list read may restore a row while the delete waits; the delete's echo fetches nothing.
      removeDeletedRows(
        entityType,
        organizationId,
        rows.filter(({ id }) => !rejected.has(id)),
      );
      if (rejected.size === 0) return;
      restoreDeletedRows(
        entityType,
        organizationId,
        rows.filter(({ id }) => rejected.has(id)),
        spanningList?.(organizationId),
      );
      toaster.info(i18n.t('c:resources_delete_denied', { count: rejected.size, total: rows.length }));
    },
    onSettled: (answer, error, { organizationId }) => {
      // A restored row is as the delete held it: remote changes did not reach the cache while the delete was pending.
      if (error || answer?.refusedIds?.length) invalidateIfLastMutation(keys.all, keys.list.org(organizationId));
    },
  };
}

/**
 * A row whose create never left the device leaves the cache here with that create, and no request goes for it.
 * @returns Null when no row is left to delete on the server.
 */
export function productDeleteVariables<TRow extends ProductRow>(
  { tenantId, organizationId }: QueryOrgContext,
  rows: TRow[],
): DeleteVariables<TRow> | null {
  const [first] = rows;
  if (!first) return null;

  const cancelled = new Set(
    cancelUnsentCreates(
      getEntityQueryKeys(first.entityType).create,
      rows.map(({ id }) => id),
    ),
  );
  removeDeletedRows(
    first.entityType,
    organizationId,
    rows.filter(({ id }) => cancelled.has(id)),
  );

  const remaining = rows.filter(({ id }) => !cancelled.has(id));
  return remaining.length === 0 ? null : { tenantId, organizationId, rows: remaining, stx: createStxForDelete() };
}
