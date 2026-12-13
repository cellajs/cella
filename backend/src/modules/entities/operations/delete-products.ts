// review status:unreviewed

import type { InferSelectModel } from 'drizzle-orm';
import type { ProductEntityType } from 'shared';
import type { ActorContext } from '#/core/context';
import { createServerStx } from '#/core/stx/create-server-stx';
import { tenantWrite } from '#/db/tenant-transaction';
import { type TombstoneTable, tombstoneRows } from '#/db/utils/tombstone-rows';
import { dispatchMutation } from '#/lib/mutation-bus';
import type { StxBase } from '#/schemas/sync-transaction-schemas';
import type { TrackedModel } from '#/tables';
import { splitDeleteByPermission } from '#/utils/idempotency';
import { log } from '#/utils/logger';

type DeleteStx = Pick<StxBase, 'mutationId' | 'sourceId'>;

interface TombstoneProductsInput<T extends TombstoneTable> {
  entityType: ProductEntityType;
  table: T;
  /** Ids the caller may delete: `splitDeleteByPermission`'s `allowedIds`, or fewer. */
  ids: string[];
  /** The delete's ids, the same `splitDeleteByPermission` was given. */
  stx: DeleteStx;
}

/** Tombstones in the transaction `txCtx` holds, which reads deleted rows: RETURNING reads the rows it just tombstoned. */
const tombstoneInOpenTransaction = async <T extends TombstoneTable>(
  txCtx: ActorContext,
  { entityType, table, ids, stx }: TombstoneProductsInput<T>,
): Promise<InferSelectModel<T>[]> => {
  const deleted = await tombstoneRows(txCtx, table, { ids, actorId: txCtx.var.actor.id, stx });
  // `table` is the table of `entityType`, a link the generic signature cannot state.
  await dispatchMutation(txCtx, `${entityType}.deleted`, { before: deleted as TrackedModel<ProductEntityType>[] });
  return deleted;
};

/**
 * Soft-deletes the live rows among `ids` and dispatches `<entityType>.deleted`, in the enclosing transaction if any.
 * @returns The rows it tombstoned; an id already deleted or outside the request's organization is absent.
 */
export const tombstoneProducts = <T extends TombstoneTable>(ctx: ActorContext, input: TombstoneProductsInput<T>): Promise<InferSelectModel<T>[]> =>
  tenantWrite(ctx, (txCtx) => tombstoneInOpenTransaction(txCtx, input), { includeDeleted: true });

interface DeleteProductsInput<T extends TombstoneTable, R> {
  entityType: ProductEntityType;
  table: T;
  ids: string[];
  /** The ids the client sent with the delete. */
  stx?: DeleteStx;
  /** Runs with the tombstoned rows in the delete's transaction, which also reads deleted rows. */
  onDelete?: (txCtx: ActorContext, deleted: InferSelectModel<T>[]) => Promise<R>;
}

/**
 * Soft-deletes the products the caller may delete; a delete sent again answers as its first attempt did.
 * @returns `onDeleteResult` is undefined when `onDelete` did not run, and never part of the route's answer.
 * @throws AppError 403 when the caller may delete none of them.
 */
export async function deleteProductsOp<T extends TombstoneTable, R = undefined>(
  ctx: ActorContext,
  { entityType, table, ids, stx = createServerStx(), onDelete }: DeleteProductsInput<T, R>,
): Promise<{ results: []; refusedIds: string[]; onDeleteResult?: R }> {
  const { allowedIds, refusedIds, onDeleteResult } = await tenantWrite(
    ctx,
    async (txCtx) => {
      // The split locks the rows and their bound hosts until the tombstone commits.
      const split = await splitDeleteByPermission(txCtx, table, entityType, ids, stx, { forUpdate: true });
      if (!split.allowedIds.length) return { ...split, onDeleteResult: undefined };
      const deleted = await tombstoneInOpenTransaction(txCtx, { entityType, table, ids: split.allowedIds, stx });
      return { ...split, onDeleteResult: await onDelete?.(txCtx, deleted) };
    },
    { includeDeleted: true },
  );

  if (allowedIds.length) log.info('Products deleted', { entityType, ids: allowedIds });

  return { results: [], refusedIds, onDeleteResult };
}
