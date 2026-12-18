// review:unreviewed

import type { UseMutationOptions } from '@tanstack/react-query';
import type { ProductEntityType } from 'shared';
import { applyArrayDelta, isArrayDelta } from 'shared/sync/array-delta';
import { asRecord } from 'shared/utils/as-record';
import { ApiError } from '~/lib/api';
import { deriveDescriptionFields } from '~/modules/common/description/description-columns';
import { cancelKeepingInvalidated } from '~/query/lists/cache-mutations';
import type { EntityKeys } from '~/query/lists/create-query-keys';
import { invalidateEmbeddingHosts, patchEmbeddingHostsOf } from '~/query/lists/embedding-hosts';
import { findInCache } from '~/query/lists/find-in-list-cache';
import type { RowBase } from '~/query/lists/types';
import { overwriteRows } from '~/query/lists/write-rows';
import { queryClient } from '~/query/query-client';
import type { QueryOrgContext } from '~/query/types';
import { type AnswerFields, mergeAnsweredRow } from '~/query/writes/answered-row';
import { sendQueuedUpdates, type UpdateSenders } from '~/query/writes/batched-update';
import { createEntityError } from '~/query/writes/entity-error';
import { invalidateIfLastMutation, syncWriteScope } from '~/query/writes/mutation-queue';
import { queuedUpdateOf, type UpdateVariables } from '~/query/writes/mutation-variables';
import { createStxForUpdate } from '~/query/writes/stx';

interface ProductRow extends RowBase {
  entityType: ProductEntityType;
  organizationId: string;
  stx?: unknown;
  updatedAt?: string | null;
}

interface ProductUpdateConfig<TOps, TRow> extends UpdateSenders<TOps, TRow> {
  keys: EntityKeys & { all: [ProductEntityType] };
  /** Per field, the columns the server derives when it stores that field. */
  derivedKeys?: AnswerFields['derivedKeys'];
}

function withOps<TRow extends RowBase>(row: TRow, ops: object): TRow {
  const fields = asRecord(row);
  const written = Object.entries(ops).map(([key, value]) => {
    const held = fields[key];
    return [key, isArrayDelta(value) ? applyArrayDelta(Array.isArray(held) ? held : [], value) : value];
  });
  return { ...row, ...Object.fromEntries(written) };
}

/** Writes queued edits back into an answered row: a settling create's later edits still wait behind the create. */
export function withQueuedEdits<TRow extends RowBase>(updateKey: readonly unknown[], row: TRow): TRow {
  const queued = queryClient.getMutationCache().findAll({ mutationKey: updateKey, status: 'pending' });
  return queued.reduce((edited, mutation) => {
    const update = queuedUpdateOf(mutation.state.variables);
    return update?.id === row.id ? withOps(edited, update.ops) : edited;
  }, row);
}

/** Writes an edit into the cached row and its embedded copies; a refusal has both fetched again. */
export function patchRow(entityType: ProductEntityType, id: string, ops: object): void {
  const cached = findInCache<ProductRow>(entityType, id);
  if (!cached) return;
  const derived = 'description' in ops && typeof ops.description === 'string' ? deriveDescriptionFields(entityType, ops.description) : {};
  const patched = { ...withOps(cached, ops), ...derived, updatedAt: new Date().toISOString() };
  overwriteRows([patched]);
  patchEmbeddingHostsOf(entityType, [id], 'update');
}

/** Merges the answered row over the cached one and its embedded copies; an uncached row stays out of the cache. */
export function writeAnsweredRow(answered: ProductRow, fields: AnswerFields): void {
  const cached = findInCache<ProductRow>(answered.entityType, answered.id);
  if (!cached) return;
  overwriteRows([mergeAnsweredRow({ ...fields, cached, answered })]);
  patchEmbeddingHostsOf(answered.entityType, [answered.id], 'update');
}

/** A product's update mutation for its hook and its offline-replay defaults, composed of the two steps above. */
export function productUpdateOptions<TRow extends ProductRow, TOps extends object>({
  keys,
  derivedKeys,
  single,
  many,
  batchable,
}: ProductUpdateConfig<TOps, TRow>): UseMutationOptions<TRow, ApiError, UpdateVariables<TOps>> {
  const [entityType] = keys.all;
  const handleError = createEntityError(entityType);

  return {
    mutationKey: keys.update,
    scope: syncWriteScope,
    mutationFn: (variables, context) => sendQueuedUpdates(variables, context, { single, many, batchable }),
    meta: { suppressGlobalErrorToast: true },
    onMutate: async ({ id, ops }) => {
      // A list fetch under way keeps the rows of pending mutations as cached; a detail fetch would replace the edit.
      await cancelKeepingInvalidated(keys.detail.byId(id));
      patchRow(entityType, id, ops);
    },
    onError: (error, { id }) => {
      // Deleted while the update was under way: nothing to report.
      if (error instanceof ApiError && error.status === 404 && !findInCache(entityType, id)) return;
      handleError('update', error);
    },
    onSuccess: (updated, { ops }) => writeAnsweredRow(updated, { mutatedKeys: ops ? Object.keys(ops) : [], derivedKeys }),
    // Reads the org key from the variables: onMutate does not run again on a replay
    onSettled: (_data, error, { id, organizationId }) => {
      if (!error) return;
      // The refused value shows until the row is fetched: a row kept from before the edit may be older than the server's.
      invalidateEmbeddingHosts(entityType, organizationId);
      for (const queryKey of [keys.list.org(organizationId), keys.detail.byId(id)]) invalidateIfLastMutation(keys.all, queryKey);
    },
  };
}

/** A product update's variables, timestamped as the edit is made: each scalar field takes an HLC timestamp, a set delta none. */
export function productUpdateVariables<TOps extends object>(
  { tenantId, organizationId }: QueryOrgContext,
  id: string,
  ops: TOps,
): UpdateVariables<TOps> {
  const scalarKeys = Object.entries(ops).flatMap(([key, value]) => (isArrayDelta(value) ? [] : [key]));
  return { tenantId, organizationId, id, ops, stx: createStxForUpdate(scalarKeys) };
}
