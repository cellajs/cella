import type { QueryClient, UseMutationOptions } from '@tanstack/react-query';
import type { ProductEntityType } from 'shared';
import { applyArrayDelta, isArrayDelta } from 'shared/sync/array-delta';
import { asRecord } from 'shared/utils/as-record';
import type { ApiError } from '~/lib/api';
import { cacheUpdate, cancelKeepingMark, writeKeepingMark } from '~/query/basic/cache-mutations';
import type { ProductKeys } from '~/query/basic/create-query-keys';
import { findInCache } from '~/query/basic/find-in-list-cache';
import { invalidateIfLastMutation } from '~/query/basic/invalidation-helpers';
import type { ItemData } from '~/query/basic/types';
import { sendQueuedUpdates, type UpdateSenders } from '~/query/offline/batched-update';
import { queuedUpdateOf, type UpdateVariables } from '~/query/offline/mutation-variables';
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

/** The row with an update's ops written into it: a scalar replaces the field, a set delta changes the array it holds. */
function withOps<TRow extends ItemData>(row: TRow, ops: object): TRow {
  const fields = asRecord(row);
  const written = Object.entries(ops).map(([key, value]) => {
    const held = fields[key];
    return [key, isArrayDelta(value) ? applyArrayDelta(Array.isArray(held) ? held : [], value) : value];
  });
  return { ...row, ...Object.fromEntries(written) };
}

/**
 * A row the server answered, with the edits of its queued updates written back into it: a create that settles puts
 * the stored row in the cache while the person's later edits of it still wait behind it.
 */
export function withQueuedEdits<TRow extends ItemData>(queryClient: QueryClient, updateKey: readonly unknown[], row: TRow): TRow {
  const queued = queryClient.getMutationCache().findAll({ mutationKey: updateKey, status: 'pending' });
  return queued.reduce((edited, mutation) => {
    const update = queuedUpdateOf(mutation.state.variables);
    return update?.id === row.id ? withOps(edited, update.ops) : edited;
  }, row);
}

/** Writes an edit into the cached row of the org lists and the detail. */
const patchCachedRow = (queryClient: QueryClient, keys: ProductKeys, organizationId: string, row: ItemData, ops: object) => {
  const patched = { ...withOps(row, ops), updatedAt: new Date().toISOString() };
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
      // A list read under way keeps the rows of pending mutations as cached; a detail read would replace the edit.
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

/** A product update's variables, stamped as the edit is made: each scalar field takes a stamp, a set delta none. */
export function productUpdateVariables<TOps extends object>(
  { tenantId, organizationId }: QueryOrgContext,
  id: string,
  ops: TOps,
): UpdateVariables<TOps> {
  const scalarKeys = Object.entries(ops).flatMap(([key, value]) => (isArrayDelta(value) ? [] : [key]));
  return { tenantId, organizationId, id, ops, stx: createStxForUpdate(scalarKeys) };
}
