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
  /** Subset of ids the caller is permitted to delete. */
  ids: string[];
  /** Sync transaction ids recorded on tombstoned rows. */
  stx: DeleteStx;
  /** Override timestamp for `deletedAt` (defaults to now; used by expiry jobs). */
  at?: string;
  /** Extra SQL predicate each row must satisfy (used by expiry jobs). */
  where?: SQL;
}

// Tombstones matching rows in the active `includeDeleted` transaction (needed so RETURNING sees soft-deleted rows).
const tombstoneInOpenTransaction = async <T extends TombstoneTable>(
  txCtx: ActorContext,
  { entityType, table, ids, stx, at, where }: TombstoneProductsInput<T>,
): Promise<InferSelectModel<T>[]> => {
  // Drizzle's generic `.update().set()` and `.returning()` lose column correlation with `T`.
  const values = { ...deleteStamps(txCtx.var.actor.id, at), stx: stxWithIds(table.stx, stx) } as PgUpdateSetSource<T>;
  const rows = await txCtx.var.db
    .update(table)
    .set(values)
    .where(and(inArray(table.id, ids), requestOrganizationWhere(txCtx, table), isNull(table.deletedAt), where))
    .returning();
  const deleted = rows as InferSelectModel<T>[];
  // Drizzle cannot correlate generic `table` with `entityType`.
  await dispatchMutation(txCtx, `${entityType}.deleted`, { before: deleted as CapturedModel<ProductEntityType>[] });
  return deleted;
};

/**
 * Soft-deletes existing rows among `ids` and dispatches `<entityType>.deleted` inside a tenant write transaction.
 * @returns Tombstoned rows; already-deleted, out-of-org, or `where`-filtered ids are omitted.
 */
export const tombstoneProducts = <T extends TombstoneTable>(ctx: ActorContext, input: TombstoneProductsInput<T>): Promise<InferSelectModel<T>[]> =>
  tenantWrite(ctx, (txCtx) => tombstoneInOpenTransaction(txCtx, input), { includeDeleted: true });

interface DeleteProductsInput<T extends TombstoneTable, R> {
  entityType: ProductEntityType;
  table: T;
  ids: string[];
  /** Client sync transaction ids (defaults to a generated server stx). */
  stx?: DeleteStx;
  /** Optional callback executed inside the delete transaction with the tombstoned rows. */
  onDelete?: (txCtx: ActorContext, deleted: InferSelectModel<T>[]) => Promise<R>;
}

/**
 * Soft-deletes permitted products idempotently (replayed deletes return the original result).
 * @returns Deleted batch result plus optional `onDeleteResult` (internal only, excluded from HTTP responses).
 * @throws AppError 403 when no requested product can be deleted.
 */
export async function deleteProductsOp<T extends TombstoneTable, R = undefined>(
  ctx: ActorContext,
  { entityType, table, ids, stx = createServerStx(), onDelete }: DeleteProductsInput<T, R>,
): Promise<{ results: []; refusedIds: string[]; onDeleteResult?: R }> {
  const { allowedIds, refusedIds, onDeleteResult } = await tenantWrite(
    ctx,
    async (txCtx) => {
      // Locks target rows until the tombstone commits.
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
