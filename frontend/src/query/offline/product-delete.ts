import { onlineManager, type QueryKey, type UseMutationOptions } from '@tanstack/react-query';
import i18n from 'i18next';
import type { ProductEntityType } from 'shared';
import type { ApiError } from '~/lib/api';
import { toaster } from '~/modules/common/toaster/toaster';
import { writeRows } from '~/query/basic/apply-entity-to-lists';
import { cacheRemove, removeDetailQueriesById } from '~/query/basic/cache-mutations';
import type { EntityKeys } from '~/query/basic/create-query-keys';
import { getEntityQueryKeys } from '~/query/basic/entity-query-registry';
import { invalidateIfLastMutation, removePendingMutations } from '~/query/basic/invalidation-helpers';
import type { ItemData } from '~/query/basic/types';
import { isUnsent } from '~/query/offline/mutation-queue';
import { createRowsOf, type DeleteVariables } from '~/query/offline/mutation-variables';
import { createStxForDelete } from '~/query/offline/stx-utils';
import { queryClient } from '~/query/query-client';
import { invalidateEmbeddingHosts, propagateEmbeddedProduct } from '~/query/realtime/propagation';
import type { QueryOrgContext } from '~/query/types';
import { createResourceError } from '~/utils/resource-error';

type ProductRow = ItemData & { entityType: ProductEntityType; organizationId: string };

/** What a delete request answers: the ids of the rows the server refused, if any. */
type DeleteAnswer = { rejectedIds?: string[] } | undefined;

interface ProductDeleteConfig<TVars, TAnswer> {
  keys: EntityKeys & { all: [ProductEntityType] };
  send: (variables: TVars) => Promise<TAnswer>;
  /** The organization's list across homes, which a row put back enters besides its home list (`writeRows`). */
  spanningList?: (organizationId: string) => QueryKey;
}

/**
 * Cancels each unsent create whose every row is deleted, offline only. Its request never left the device: the rows end
 * here. A create that holds a row to keep, one that was attempted, and any create online is sent, and the delete
 * follows it.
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

/**
 * Takes deleted rows out of the organization's lists and their details, cancels their queued updates, and strips their embedded copies.
 * @public
 */
export function removeDeletedRows(entityType: ProductEntityType, organizationId: string, rows: ItemData[]): void {
  if (rows.length === 0) return;
  const keys = getEntityQueryKeys(entityType);
  const ids = rows.map(({ id }) => id);
  removePendingMutations(keys.update, ids);
  cacheRemove(keys.list.org(organizationId), rows);
  removeDetailQueriesById(keys.detail.base, ids);
  propagateEmbeddedProduct(entityType, ids, 'remove');
}

/**
 * Puts back rows a delete took out. Propagation cannot put an embedded copy back: the hosts read again.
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
      const rejected = new Set(answer?.rejectedIds);
      // A replayed create or a list read may have put a row back while the delete waited, and its own echo fetches nothing.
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
      // A row put back is as the delete held it: remote changes were kept from the cache while it was pending.
      if (error || answer?.rejectedIds?.length) invalidateIfLastMutation(keys.all, keys.list.org(organizationId));
    },
  };
}

/**
 * A product delete's variables, built as the delete is made. A row whose create never left the device
 * (`cancelUnsentCreates`) leaves the cache here with that create and its queued updates, and no request goes for it.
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
