// review:unreviewed

import type { UseMutationOptions } from '@tanstack/react-query';
import type { ProductEntityType } from 'shared';
import { applyArrayDelta, isArrayDelta } from 'shared/sync/array-delta';
import { asRecord } from 'shared/utils/as-record';
import type { ApiError } from '~/lib/api';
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
import { invalidateIfLastMutation } from '~/query/writes/mutation-queue';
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

export function patchRow(entityType: ProductEntityType, id: string, ops: object): ProductRow | undefined {
  const previous = findInCache<ProductRow>(entityType, id);
  if (!previous) return previous;
  const patched = { ...withOps(previous, ops), updatedAt: new Date().toISOString() };
  overwriteRows([patched]);
  patchEmbeddingHostsOf(entityType, [id], 'update');
  return previous;
}

/** Puts back the row an edit replaced; false when the row left the cache meanwhile, which a rollback must not undo. */
export function putBackRow(previous: ProductRow): boolean {
  if (!findInCache(previous.entityType, previous.id)) return false;
  overwriteRows([previous]);
  // Embedded copies hold the edit under a newer HLC timestamp than the row put back: the hosts refetch.
  invalidateEmbeddingHosts(previous.entityType, previous.organizationId);
  return true;
}

/** Merges the answered row over the cached one and its embedded copies; an uncached row stays out of the cache. */
export function writeAnsweredRow(answered: ProductRow, fields: AnswerFields): void {
  const cached = findInCache<ProductRow>(answered.entityType, answered.id);
  if (!cached) return;
  overwriteRows([mergeAnsweredRow({ ...fields, cached, answered })]);
  patchEmbeddingHostsOf(answered.entityType, [answered.id], 'update');
}

/** A product's update mutation for its hook and its offline-replay defaults, composed of the three steps above. */
export function productUpdateOptions<TRow extends ProductRow, TOps extends object>({
  keys,
  derivedKeys,
  single,
  many,
  batchable,
}: ProductUpdateConfig<TOps, TRow>): UseMutationOptions<TRow, ApiError, UpdateVariables<TOps>, { previous: ProductRow | undefined }> {
  const [entityType] = keys.all;
  const handleError = createEntityError(entityType);

  return {
    mutationKey: keys.update,
    scope: { id: entityType },
    mutationFn: (variables, context) => sendQueuedUpdates(variables, context, { single, many, batchable }),
    meta: { suppressGlobalErrorToast: true },
    onMutate: async ({ id, ops }) => {
      // A list fetch under way keeps the rows of pending mutations as cached; a detail fetch would replace the edit.
      await cancelKeepingInvalidated(keys.detail.byId(id));
      return { previous: patchRow(entityType, id, ops) };
    },
    onError: (error, _variables, context) => {
      // Deleted while the update was under way: nothing to report.
      if (context?.previous && !putBackRow(context.previous)) return;
      handleError('update', error);
    },
    onSuccess: (updated, { ops }) => writeAnsweredRow(updated, { mutatedKeys: ops ? Object.keys(ops) : [], derivedKeys }),
    // Reads the org key from the variables: onMutate does not run again on a replay
    onSettled: (_data, error, { id, organizationId }) => {
      if (!error) return;
      // The row put back is as the edit found it: remote changes did not reach the cache while the edit was pending.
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
