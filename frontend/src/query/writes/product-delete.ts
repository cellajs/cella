// review:unreviewed

import { onlineManager, type UseMutationOptions } from '@tanstack/react-query';
import i18n from 'i18next';
import type { ProductEntityType } from 'shared';
import type { ApiError } from '~/lib/api';
import { isTKey } from '~/lib/i18n-locales';
import { toaster } from '~/modules/common/toaster/toaster';
import { cacheRemove, removeDetailQueriesById } from '~/query/lists/cache-mutations';
import type { EntityKeys } from '~/query/lists/create-query-keys';
import { invalidateEmbeddingHosts, patchEmbeddingHostsOf } from '~/query/lists/embedding-hosts';
import { getEntityQueryKeys } from '~/query/lists/entity-query-registry';
import type { RowBase } from '~/query/lists/types';
import { queryClient } from '~/query/query-client';
import type { QueryOrgContext } from '~/query/types';
import { type BatchRefusals, deleteInBatches } from '~/query/writes/delete-in-batches';
import { createEntityError } from '~/query/writes/entity-error';
import { invalidateIfLastMutation, isUnsent, removeQueuedUpdates, syncWriteScope } from '~/query/writes/mutation-queue';
import { createRowsOf, type DeleteVariables } from '~/query/writes/mutation-variables';
import { createStxForDelete } from '~/query/writes/stx';

interface ProductRow extends RowBase {
  entityType: ProductEntityType;
  organizationId: string;
}

interface ProductDeleteConfig<TVars> {
  keys: EntityKeys & { all: [ProductEntityType] };
  /** One request of at most `batchDeleteMax` rows: a longer delete calls it once per batch, each with the delete's `stx`. */
  send: (variables: TVars) => Promise<Pick<BatchRefusals, 'refusedIds'> & Partial<BatchRefusals>>;
}

// Offline: cancels unsent creates whose rows are all being deleted and returns their ids.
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

/** A product's delete mutation for its hook and its offline-replay defaults. */
export function productDeleteOptions<TVars extends DeleteVariables<ProductRow>>({
  keys,
  send,
}: ProductDeleteConfig<TVars>): UseMutationOptions<BatchRefusals, ApiError, TVars> {
  const [entityType] = keys.all;
  const handleError = createEntityError(entityType);

  return {
    mutationKey: keys.delete,
    scope: syncWriteScope,
    mutationFn: (variables) => deleteInBatches(variables.rows, (rows) => send({ ...variables, rows })),
    meta: { suppressGlobalErrorToast: true },
    onMutate: ({ organizationId, rows }) => removeDeletedRows(entityType, organizationId, rows),
    onError: (error) => handleError('delete', error),
    onSuccess: (answer, { organizationId, rows }) => {
      const rejected = new Set(answer.refusedIds);
      // A replayed create or a list fetch may put a row back while the delete waits; the delete's echo fetches nothing.
      removeDeletedRows(
        entityType,
        organizationId,
        rows.filter(({ id }) => !rejected.has(id)),
      );
      if (!rejected.size) return;
      // Show specific toast messages for known rejection reasons, then summarize remaining rejected rows.
      const told = new Set<string>();
      for (const [reason, ids] of Object.entries(answer.refusalReasons)) {
        const key = `error:${reason}.text`;
        if (!isTKey(key)) continue;
        toaster.info(i18n.t(key, { resource: i18n.t(`c:${entityType}`) }));
        for (const id of ids) told.add(id);
      }
      const untold = answer.refusedIds.filter((id) => !told.has(id)).length;
      if (untold) toaster.info(i18n.t('c:resources_delete_denied', { count: untold, total: rows.length }));
    },
    onSettled: (answer, error, { organizationId }) => {
      if (!error && !answer?.refusedIds.length) return;
      // Refetch to restore any rejected rows from the server.
      invalidateEmbeddingHosts(entityType, organizationId);
      invalidateIfLastMutation(keys.all, keys.list.org(organizationId));
    },
  };
}

/** Builds delete variables after cancelling offline unsent creates locally; returns null if nothing remains to send. */
export function productDeleteVariables<TRow extends ProductRow>(
  { tenantId, organizationId }: QueryOrgContext,
  rows: TRow[],
): DeleteVariables<TRow> | null {
  const [first] = rows;
  if (!first) return null;

  const keys = getEntityQueryKeys(first.entityType);
  const cancelled = new Set(
    cancelUnsentCreates(
      keys.create,
      rows.map(({ id }) => id),
    ),
  );
  // The server never got these rows: any queued write of one, a publish or a move too, could only fail.
  removeQueuedUpdates(keys.all, [...cancelled]);
  removeDeletedRows(
    first.entityType,
    organizationId,
    rows.filter(({ id }) => cancelled.has(id)),
  );

  const remaining = rows.filter(({ id }) => !cancelled.has(id));
  return remaining.length === 0 ? null : { tenantId, organizationId, rows: remaining, stx: createStxForDelete() };
}
