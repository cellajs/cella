// review:unreviewed

import { and, eq } from 'drizzle-orm';
import type { PgColumn, PgTable, PgUpdateSetSource } from 'drizzle-orm/pg-core';
import type { ProductEntityType } from 'shared';
import { AppError } from '#/core/app-error';
import type { ActorContext } from '#/core/context';
import { requirePreconditionsChecked } from '#/core/preconditions';
import { resolveServerFieldOps } from '#/core/stx/resolve-update';
import { tenantWrite } from '#/db/tenant-transaction';
import { requestOrganizationWhere } from '#/db/utils/request-organization';
import { updateStamps } from '#/db/utils/stamps';
import { dispatchMutation } from '#/lib/mutation-bus';
import { partitionByPermission } from '#/permissions/split-by-permission';
import type { EntityModel } from '#/tables';
import { log } from '#/utils/logger';

/**
 * Updates one locked, authorized row inside the enclosing transaction; throws a 403 `AppError` to reject the row.
 * @returns The written row; null when no field was accepted.
 */
export type RowWriter<K extends ProductEntityType, I> = (txCtx: ActorContext, row: EntityModel<K>, item: I) => Promise<EntityModel<K> | null>;

/** Per-item batch update result using the request's original `id` spelling. */
type RowOutcome<M> =
  { outcome: 'written'; id: string; before: M; row: M } | { outcome: 'unchanged'; id: string; row: M } | { outcome: 'rejected'; id: string };

interface UpdateProductsInput<K extends ProductEntityType, I extends { id: string }> {
  entityType: K;
  items: I[];
  writeRow: RowWriter<K, I>;
}

/**
 * Updates a batch of products in one transaction, returning saved rows and rejected ids in request order.
 * @throws AppError 403 when every row is rejected.
 */
export async function updateProductsOp<K extends ProductEntityType, I extends { id: string }>(
  ctx: ActorContext,
  { entityType, items, writeRow }: UpdateProductsInput<K, I>,
): Promise<{ results: EntityModel<K>[]; rejectedIds: string[] }> {
  const ids = items.map(({ id }) => id);
  const { response, outcomes } = await tenantWrite(ctx, async (txCtx) => {
    const rows = await lockUpdatableRows(txCtx, entityType, ids);
    const outcomes = await writeEachRow(txCtx, items, rows, writeRow);
    const response = batchUpdateResponse(entityType, outcomes);
    await dispatchUpdated(txCtx, entityType, outcomes);
    return { response, outcomes };
  });

  const writtenIds = outcomes.flatMap((outcome) => (outcome.outcome === 'written' ? [outcome.row.id] : []));
  if (writtenIds.length) log.info('Products updated', { entityType, ids: writtenIds });

  return response;
}

/**
 * Locks updatable rows for `ids` in id order until the transaction ends; missing or unauthorized ids are omitted.
 * @public
 */
export async function lockUpdatableRows<K extends ProductEntityType>(txCtx: ActorContext, entityType: K, ids: string[]) {
  const { allowed } = await partitionByPermission(txCtx, 'update', entityType, ids, { forUpdate: true });
  return new Map(allowed.map((row) => [row.id, row]));
}

/**
 * Runs `writeRow` per item in a savepoint; a 403 rejects and rolls back only that row.
 * @public
 */
export async function writeEachRow<K extends ProductEntityType, I extends { id: string }>(
  txCtx: ActorContext,
  items: I[],
  rows: Map<string, EntityModel<K>>,
  writeRow: RowWriter<K, I>,
): Promise<RowOutcome<EntityModel<K>>[]> {
  const outcomes: RowOutcome<EntityModel<K>>[] = [];
  for (const item of items) {
    const { id } = item;
    const before = rows.get(id.toLowerCase());
    if (!before) {
      outcomes.push({ outcome: 'rejected', id });
      continue;
    }
    try {
      const updated = await tenantWrite(txCtx, (rowCtx) => writeRow(rowCtx, before, item));
      outcomes.push(updated ? { outcome: 'written', id, before, row: updated } : { outcome: 'unchanged', id, row: before });
    } catch (error) {
      if (!(error instanceof AppError) || error.status !== 403) throw error;
      outcomes.push({ outcome: 'rejected', id });
    }
  }
  return outcomes;
}

/**
 * Returns batch update results and rejected ids in request order.
 * @throws AppError 403 when every row is rejected.
 * @public
 */
export function batchUpdateResponse<M>(entityType: ProductEntityType, outcomes: RowOutcome<M>[]): { results: M[]; rejectedIds: string[] } {
  const results: M[] = [];
  const rejectedIds: string[] = [];
  for (const outcome of outcomes) {
    if (outcome.outcome === 'rejected') rejectedIds.push(outcome.id);
    else results.push(outcome.row);
  }
  if (!results.length) throw new AppError(403, 'forbidden', 'warn', { entityType });
  return { results, rejectedIds };
}

/**
 * Dispatches `<entityType>.updated` for written rows; the mutation bus requires `before` and `after` index-aligned.
 * @public
 */
export async function dispatchUpdated<K extends ProductEntityType>(txCtx: ActorContext, entityType: K, outcomes: RowOutcome<EntityModel<K>>[]) {
  const written = outcomes.filter((outcome) => outcome.outcome === 'written');
  if (!written.length) return;

  const event: `${ProductEntityType}.updated` = `${entityType}.updated`;
  await dispatchMutation(txCtx, event, { before: written.map(({ before }) => before), after: written.map(({ row }) => row) });
}

/** Pairs the rows one UPDATE returned with the rows locked before it, as `before` and `after` lists the mutation bus takes. */
export function alignUpdated<TRow extends { id: string }>(locked: TRow[], updated: TRow[]): { before: TRow[]; after: TRow[] } {
  const updatedById = new Map(updated.map((row) => [row.id, row]));
  const before = locked.filter(({ id }) => updatedById.has(id));
  return { before, after: before.flatMap(({ id }) => updatedById.get(id) ?? []) };
}

/** Product table columns required for server-driven updates. */
export type UpdatableTable = PgTable & Record<'id' | 'organizationId' | 'updatedAt', PgColumn>;

interface ProductWrite<K extends ProductEntityType> {
  entityType: K;
  table: UpdatableTable;
  entity: EntityModel<K>;
}

/**
 * Writes `ops` (and extra non-clocked `columns`) to a locked product row, returning whether any fields changed.
 * @throws AppError 404 when the row is no longer in the request's organization.
 */
export async function writeServerUpdate<K extends ProductEntityType>(
  txCtx: ActorContext,
  { entityType, table, entity }: ProductWrite<K>,
  ops: Record<string, unknown>,
  columns: Record<string, unknown> = {},
): Promise<{ row: EntityModel<K>; written: boolean }> {
  const resolved = resolveServerFieldOps(entity, ops);
  if (!resolved.changed) {
    requirePreconditionsChecked(txCtx, entityType);
    return { row: entity, written: false };
  }

  // Cast: Drizzle cannot verify update keys against a generic table parameter.
  const values = { ...resolved.values, ...columns, stx: resolved.stx, ...updateStamps(txCtx.var.actor.id) } as PgUpdateSetSource<UpdatableTable>;
  const [updated] = await txCtx.var.db
    .update(table)
    .set(values)
    .where(and(eq(table.id, entity.id), requestOrganizationWhere(txCtx, table)))
    .returning();
  if (!updated) throw new AppError(404, 'not_found', 'warn', { entityType });
  // Cast: `table` matches `entityType` at runtime.
  const after = updated as EntityModel<K>;
  const event: `${ProductEntityType}.updated` = `${entityType}.updated`;
  await dispatchMutation(txCtx, event, { before: [entity], after: [after] });
  return { row: after, written: true };
}
