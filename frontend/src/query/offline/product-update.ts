import type { QueryClient, UseMutationOptions } from '@tanstack/react-query';
import type { ProductEntityType } from 'shared';
import type { ApiError } from '~/lib/api';
import { cacheUpdate, cancelKeepingMark, writeKeepingMark } from '~/query/basic/cache-mutations';
import type { ProductKeys } from '~/query/basic/create-query-keys';
import { findInCache } from '~/query/basic/find-in-list-cache';
import { invalidateIfLastMutation } from '~/query/basic/invalidation-helpers';
import type { ItemData } from '~/query/basic/types';
import { sendQueuedUpdates, type UpdateSenders } from '~/query/offline/batched-update';
import type { UpdateVariables } from '~/query/offline/mutation-variables';
import type { PreparedVars } from '~/query/offline/prepared-mutation';
import { squashIntoPendingCreate, squashPendingMutation } from '~/query/offline/squash-utils';
import { createStxForUpdate } from '~/query/offline/stx-utils';
import { mergeServerResponse, writeEntityToCache } from '~/query/offline/update-success-utils';
import type { QueryOrgContext } from '~/query/types';
import { createResourceError } from '~/utils/resource-error';

type ProductRow = ItemData & { entityType: ProductEntityType; stx?: unknown; updatedAt?: string | null };

interface ProductUpdateConfig<TOps, TRow> extends UpdateSenders<TOps, TRow> {
  entityType: ProductEntityType;
  keys: ProductKeys;
  /** Passed to `mergeServerResponse`: per field, the columns the server stamps when it stores that field. */
  derivedKeys?: Record<string, readonly string[]> & { description?: never };
}

/** Writes an edit into the cached row of the org lists and the detail. */
const patchCachedRow = (queryClient: QueryClient, keys: ProductKeys, organizationId: string, row: ItemData, ops: object) => {
  const patched = { ...row, ...ops, updatedAt: new Date().toISOString() };
  cacheUpdate(keys.list.org(organizationId), [patched]);
  writeKeepingMark(queryClient, keys.detail.byId(row.id), () => patched);
};

/** A product's update mutation, for its live hook and its offline-replay defaults: the edit shows at once, an error rolls it back unless the row was deleted meanwhile, and the stored row comes back through `mergeServerResponse`. */
export function productUpdateOptions<TRow extends ProductRow, TOps extends object>(
  queryClient: QueryClient,
  { entityType, keys, derivedKeys, single, many, batchable }: ProductUpdateConfig<TOps, TRow>,
): UseMutationOptions<TRow, ApiError, UpdateVariables<TOps>, { previous: TRow | undefined }> {
  const findRow = (id: string) => findInCache<TRow>(entityType, id);
  const handleError = createResourceError(entityType);

  // Each callback reads the org key from its variables: onMutate does not run again on a replay
  return {
    mutationKey: keys.update,
    scope: { id: entityType },
    mutationFn: (variables, context) => sendQueuedUpdates(variables, context, { single, many, batchable }),
    meta: { suppressGlobalErrorToast: true },
    onMutate: async ({ organizationId, id, ops }) => {
      await cancelKeepingMark(queryClient, keys.list.org(organizationId));
      await cancelKeepingMark(queryClient, keys.detail.byId(id));

      const previous = findRow(id);
      if (previous) patchCachedRow(queryClient, keys, organizationId, previous, ops);
      return { previous };
    },
    onError: (error, { organizationId }, context) => {
      // Deleted while the update was under way: nothing to report, and a rollback would put the row back in the cache.
      if (context?.previous && !findRow(context.previous.id)) return;
      handleError('update', error);
      if (!context?.previous) return;
      cacheUpdate(keys.list.org(organizationId), [context.previous]);
      writeKeepingMark(queryClient, keys.detail.byId(context.previous.id), () => context.previous);
    },
    onSuccess: (updated, { organizationId, ops }) => {
      const mutatedKeys = ops ? Object.keys(ops) : [];
      const merged = mergeServerResponse({ queryClient, cached: findRow(updated.id), serverEntity: updated, mutatedKeys, derivedKeys });
      writeEntityToCache({ entity: merged, listKey: keys.list.org(organizationId), detailKey: keys.detail.byId(updated.id), queryClient });
    },
    onSettled: (_data, error, { organizationId }) => {
      if (error) invalidateIfLastMutation(queryClient, keys.all, keys.list.org(organizationId));
    },
  };
}

/** The prepare step of a product's update: an edit of a row whose create has not left the device folds into that create when `creatableKeys` (the create item schema's keys) names each field it changes; any other edit takes its stx now and squashes into the row's queued update. */
export function prepareProductUpdate<TOps extends object>(
  queryClient: QueryClient,
  keys: ProductKeys,
  { tenantId, organizationId, id, ops }: QueryOrgContext & { id: string; ops: TOps },
  creatableKeys?: readonly string[],
): PreparedVars<UpdateVariables<TOps>> {
  if (creatableKeys && squashIntoPendingCreate(queryClient, keys.create, id, ops, creatableKeys)) {
    const [entityType] = keys.all;
    const cached = findInCache<ItemData>(entityType, id);
    if (cached) patchCachedRow(queryClient, keys, organizationId, cached, ops);
    return { kind: 'coalesced' };
  }

  const { ops: mergedOps, stx } = squashPendingMutation(queryClient, keys.update, id, ops, createStxForUpdate(Object.keys(ops)));
  return { kind: 'run', vars: { tenantId, organizationId, id, ops: mergedOps, stx } };
}
