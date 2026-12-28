// review:unreviewed

import type { UseMutationOptions } from '@tanstack/react-query';
import type { ProductEntityType } from 'shared';
import { applyArrayDelta, isArrayDelta } from 'shared/sync/array-delta';
import { asRecord } from 'shared/utils/as-record';
import { ApiError } from '~/lib/api';
import { deriveDescriptionFields, guardYjsOwnedFields } from '~/modules/common/description/description-columns';
import { cancelKeepingInvalidated } from '~/query/lists/cache-mutations';
import type { EntityKeys } from '~/query/lists/create-query-keys';
import { invalidateEmbeddingHosts, patchEmbeddingHostsOf } from '~/query/lists/embedding-hosts';
import { findInCache } from '~/query/lists/find-in-list-cache';
import type { RowBase } from '~/query/lists/types';
import { overwriteRows } from '~/query/lists/write-rows';
import { queryClient } from '~/query/query-client';
import type { QueryOrgContext } from '~/query/types';
import { createEntityError } from '~/query/writes/entity-error';
import { invalidateIfLastMutation, isQueued, rowIdsOfMutations, syncWriteOptions } from '~/query/writes/mutation-queue';
import { queuedUpdateOf, type UpdateVariables } from '~/query/writes/mutation-variables';
import { sendQueuedUpdates, type UpdateSenders } from '~/query/writes/send-queued-updates';
import { createStxForUpdate } from '~/query/writes/stx';

interface ProductRow extends RowBase {
  entityType: ProductEntityType;
  organizationId: string;
  stx?: unknown;
  updatedAt?: string | null;
}

interface ProductUpdateConfig<TOps, TRow> extends UpdateSenders<TOps, TRow> {
  keys: EntityKeys & { all: [ProductEntityType] };
}

function withOps<TRow extends RowBase>(row: TRow, ops: object): TRow {
  const fields = asRecord(row);
  const written = Object.entries(ops).map(([key, value]) => {
    const held = fields[key];
    return [key, isArrayDelta(value) ? applyArrayDelta(Array.isArray(held) ? held : [], value) : value];
  });
  return { ...row, ...Object.fromEntries(written) };
}

/** Reapplies pending queued updates onto a server-returned row (e.g., updates queued behind a settling create). */
export function withQueuedEdits<TRow extends RowBase>(updateKey: readonly unknown[], row: TRow): TRow {
  const queued = queryClient.getMutationCache().findAll({ mutationKey: updateKey, status: 'pending' });
  return queued.reduce((edited, mutation) => {
    const update = queuedUpdateOf(mutation.state.variables);
    return update?.id === row.id ? withOps(edited, update.ops) : edited;
  }, row);
}

/** Applies optimistic edits to the cached row and its embedded copies; a rejection refetches both. */
export function patchRow(entityType: ProductEntityType, id: string, ops: object): void {
  const cached = findInCache<ProductRow>(entityType, id);
  if (!cached) return;
  const derived = 'description' in ops && typeof ops.description === 'string' ? deriveDescriptionFields(entityType, ops.description) : {};
  const patched = { ...withOps(cached, ops), ...derived, updatedAt: new Date().toISOString() };
  overwriteRows([patched]);
  patchEmbeddingHostsOf(entityType, [id], 'update');
}

/**
 * Writes a server-returned row over the cached copy and its embedded hosts (no-op if uncached).
 * Writes nothing while a later write of the row waits: that write's own response brings the whole row.
 * @param skipKeys - Fields the response omits or holds in another shape; the cached value stays until the next list fetch.
 */
export function writeReturnedRow(returned: ProductRow, { skipKeys = [] }: { skipKeys?: string[] } = {}): void {
  const { entityType, id } = returned;
  const cached = findInCache<ProductRow>(entityType, id);
  if (!cached || rowIdsOfMutations(queryClient, entityType, { predicate: isQueued }).has(id)) return;
  const skipped = Object.fromEntries(Object.entries(cached).filter(([key]) => skipKeys.includes(key)));
  overwriteRows([{ ...cached, ...guardYjsOwnedFields(entityType, returned, cached), ...skipped }]);
  patchEmbeddingHostsOf(entityType, [id], 'update');
}

/** Shared product update mutation options for hooks and offline-replay defaults. */
export function productUpdateOptions<TRow extends ProductRow, TOps extends object>({
  keys,
  single,
  many,
  batchable,
}: ProductUpdateConfig<TOps, TRow>): UseMutationOptions<TRow, ApiError, UpdateVariables<TOps>> {
  const [entityType] = keys.all;
  const handleError = createEntityError(entityType);

  return {
    mutationKey: keys.update,
    ...syncWriteOptions,
    mutationFn: (variables, context) => sendQueuedUpdates(variables, context, { single, many, batchable }),
    onMutate: async ({ id, ops }) => {
      // Cancel in-flight detail fetches so they cannot overwrite the optimistic edit.
      await cancelKeepingInvalidated(keys.detail.byId(id));
      patchRow(entityType, id, ops);
    },
    onError: (error, { id }) => {
      // Suppress 404 toast if the row was already removed from cache while updating.
      if (error instanceof ApiError && error.status === 404 && !findInCache(entityType, id)) return;
      handleError('update', error);
    },
    onSuccess: (updated) => writeReturnedRow(updated),
    // Read `organizationId` from variables because `onMutate` does not run on replay.
    onSettled: (_data, error, { id, organizationId }) => {
      if (!error) return;
      // Refetch to replace the rejected optimistic value with current server state.
      invalidateEmbeddingHosts(entityType, organizationId);
      for (const queryKey of [keys.list.org(organizationId), keys.detail.byId(id)]) invalidateIfLastMutation(keys.all, queryKey);
    },
  };
}

/** A product update's variables, timed as the edit is made: each scalar field takes the edit time, a set delta none. */
export function productUpdateVariables<TOps extends object>({ organizationId }: QueryOrgContext, id: string, ops: TOps): UpdateVariables<TOps> {
  const scalarKeys = Object.entries(ops).flatMap(([key, value]) => (isArrayDelta(value) ? [] : [key]));
  return { organizationId, id, ops, stx: createStxForUpdate(scalarKeys) };
}
