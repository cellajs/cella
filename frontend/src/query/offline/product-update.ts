import type { UseMutationOptions } from '@tanstack/react-query';
import type { ProductEntityType } from 'shared';
import { applyArrayDelta, isArrayDelta } from 'shared/sync/array-delta';
import { asRecord } from 'shared/utils/as-record';
import type { ApiError } from '~/lib/api';
import { overwriteRows } from '~/query/basic/apply-entity-to-lists';
import { cancelKeepingMark } from '~/query/basic/cache-mutations';
import type { EntityKeys } from '~/query/basic/create-query-keys';
import { findInCache } from '~/query/basic/find-in-list-cache';
import { invalidateIfLastMutation } from '~/query/basic/invalidation-helpers';
import type { ItemData } from '~/query/basic/types';
import { sendQueuedUpdates, type UpdateSenders } from '~/query/offline/batched-update';
import { queuedUpdateOf, type UpdateVariables } from '~/query/offline/mutation-variables';
import { createStxForUpdate } from '~/query/offline/stx-utils';
import { type AnswerFields, mergeServerResponse } from '~/query/offline/update-success-utils';
import { queryClient } from '~/query/query-client';
import { invalidateEmbeddingHosts, propagateEmbeddedProduct } from '~/query/realtime/propagation';
import type { QueryOrgContext } from '~/query/types';
import { createResourceError } from '~/utils/resource-error';

type ProductRow = ItemData & { entityType: ProductEntityType; organizationId: string; stx?: unknown; updatedAt?: string | null };

interface ProductUpdateConfig<TOps, TRow> extends UpdateSenders<TOps, TRow> {
  keys: EntityKeys & { all: [ProductEntityType] };
  /** Passed to `mergeServerResponse`: per field, the columns the server stamps when it stores that field. */
  derivedKeys?: AnswerFields['derivedKeys'];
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
export function withQueuedEdits<TRow extends ItemData>(updateKey: readonly unknown[], row: TRow): TRow {
  const queued = queryClient.getMutationCache().findAll({ mutationKey: updateKey, status: 'pending' });
  return queued.reduce((edited, mutation) => {
    const update = queuedUpdateOf(mutation.state.variables);
    return update?.id === row.id ? withOps(edited, update.ops) : edited;
  }, row);
}

/** Writes an edit's ops into the cached row and its embedded copies, stamped now; returns the row as it was, if cached. */
export function patchRow<TRow extends ProductRow>(entityType: ProductEntityType, id: string, ops: object): TRow | undefined {
  const previous = findInCache<TRow>(entityType, id);
  if (!previous) return previous;
  overwriteRows([{ ...withOps(previous, ops), updatedAt: new Date().toISOString() }]);
  propagateEmbeddedProduct(entityType, [id], 'update');
  return previous;
}

/** Puts back the row an edit replaced; false when the row left the cache meanwhile, which a rollback must not undo. */
export function restoreRow(previous: ProductRow): boolean {
  if (!findInCache(previous.entityType, previous.id)) return false;
  overwriteRows([previous]);
  // Embedded copies hold the edit under a newer stamp than the restored row: the hosts read again.
  invalidateEmbeddingHosts(previous.entityType, previous.organizationId);
  return true;
}

/** Writes the row a write answered over the cached one (`mergeServerResponse`) and its embedded copies; an uncached row stays out. */
export function writeAnsweredRow<TRow extends ProductRow>(answered: TRow, fields: AnswerFields): void {
  const cached = findInCache<TRow>(answered.entityType, answered.id);
  if (!cached) return;
  overwriteRows([mergeServerResponse({ ...fields, cached, serverEntity: answered })]);
  propagateEmbeddedProduct(answered.entityType, [answered.id], 'update');
}

/** A product's update mutation for its live hook and its offline-replay defaults, composed of the three steps above. */
export function productUpdateOptions<TRow extends ProductRow, TOps extends object>({
  keys,
  derivedKeys,
  single,
  many,
  batchable,
}: ProductUpdateConfig<TOps, TRow>): UseMutationOptions<TRow, ApiError, UpdateVariables<TOps>, { previous: TRow | undefined }> {
  const [entityType] = keys.all;
  const handleError = createResourceError(entityType);

  return {
    mutationKey: keys.update,
    scope: { id: entityType },
    mutationFn: (variables, context) => sendQueuedUpdates(variables, context, { single, many, batchable }),
    meta: { suppressGlobalErrorToast: true },
    onMutate: async ({ id, ops }) => {
      // A list read under way keeps the rows of pending mutations as cached; a detail read would replace the edit.
      await cancelKeepingMark(keys.detail.byId(id));
      return { previous: patchRow<TRow>(entityType, id, ops) };
    },
    onError: (error, _variables, context) => {
      // Deleted while the update was under way: nothing to report.
      if (context?.previous && !restoreRow(context.previous)) return;
      handleError('update', error);
    },
    onSuccess: (updated, { ops }) => writeAnsweredRow(updated, { mutatedKeys: ops ? Object.keys(ops) : [], derivedKeys }),
    // Reads the org key from the variables: onMutate does not run again on a replay
    onSettled: (_data, error, { organizationId }) => {
      if (error) invalidateIfLastMutation(keys.all, keys.list.org(organizationId));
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
