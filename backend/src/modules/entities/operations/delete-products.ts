// review:unreviewed

import { and, type InferSelectModel, inArray, isNull, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable, PgUpdateSetSource } from 'drizzle-orm/pg-core';
import type { ProductEntityType } from 'shared';
import type { ActorContext } from '#/core/context';
import { createServerStx } from '#/core/stx/create-server-stx';
import { tenantWrite } from '#/db/tenant-transaction';
import { requestOrganizationWhere } from '#/db/utils/request-organization';
import { deleteStamps } from '#/db/utils/stamps';
import { stxWithIds } from '#/db/utils/stx-ids';
import { dispatchMutation } from '#/lib/mutation-bus';
import type { StxBase } from '#/schemas/sync-transaction-schemas';
import type { CapturedModel } from '#/tables';
import { splitDeleteByPermission } from '#/utils/idempotency';
import { log } from '#/utils/logger';

type DeleteStx = Pick<StxBase, 'mutationId' | 'sourceId'>;

/** A product table with `auditColumns`, `tombstoneColumns` and `stx`. */
type TombstoneTable = PgTable &
  Record<'id' | 'tenantId' | 'organizationId' | 'createdBy' | 'updatedAt' | 'updatedBy' | 'deletedAt' | 'deletedBy' | 'stx', PgColumn>;

interface TombstoneProductsInput<T extends TombstoneTable> {
  entityType: ProductEntityType;
  table: T;
  /** Ids the caller may delete: `splitDeleteByPermission`'s `allowedIds`, or fewer. */
  ids: string[];
  /** The delete's ids, stored on each row it removes. */
  stx: DeleteStx;
  /** The moment of the tombstone, default now; an app's expiry write sets it. */
  at?: string;
  /** A condition each row must also meet; an app's expiry write sets it. */
  where?: SQL;
}

/**
 * Tombstones the existing rows among `ids` in the request's tenant and organization, in the transaction `txCtx` holds.
 * That transaction reads deleted rows: RETURNING reads the rows it just tombstoned.
 */
const tombstoneInOpenTransaction = async <T extends TombstoneTable>(
  txCtx: ActorContext,
  { entityType, table, ids, stx, at, where }: TombstoneProductsInput<T>,
): Promise<InferSelectModel<T>[]> => {
  // Casts: Drizzle types a generic table's update loosely; `T` holds each written column and RETURNING gives full rows.
  const values = { ...deleteStamps(txCtx.var.actor.id, at), stx: stxWithIds(table.stx, stx) } as PgUpdateSetSource<T>;
  const rows = await txCtx.var.db
    .update(table)
    .set(values)
    .where(and(inArray(table.id, ids), requestOrganizationWhere(txCtx, table), isNull(table.deletedAt), where))
    .returning();
  const deleted = rows as InferSelectModel<T>[];
  // `table` is the table of `entityType`, a link the generic signature cannot state.
  await dispatchMutation(txCtx, `${entityType}.deleted`, { before: deleted as CapturedModel<ProductEntityType>[] });
  return deleted;
};

/**
 * Soft-deletes the existing rows among `ids` and dispatches `<entityType>.deleted`, in the enclosing transaction if any.
 * @returns The rows it tombstoned; an id already deleted, outside the request's organization or refused by `where` is absent.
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
      const split = await splitDeleteByPermission(txCtx, table, entityType, ids);
      if (!split.allowedIds.length) return { ...split, onDeleteResult: undefined };
      const deleted = await tombstoneInOpenTransaction(txCtx, { entityType, table, ids: split.allowedIds, stx });
      return { ...split, onDeleteResult: await onDelete?.(txCtx, deleted) };
    },
    { includeDeleted: true },
  );

  if (allowedIds.length) log.info('Products deleted', { entityType, ids: allowedIds });

  return { results: [], refusedIds, onDeleteResult };
}
