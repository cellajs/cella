// review status:unreviewed

import { and, eq } from 'drizzle-orm';
import type { PgColumn, PgTable, PgUpdateSetSource } from 'drizzle-orm/pg-core';
import type { ProductEntityType } from 'shared';
import type { ActorContext, OrgContext } from '#/core/context';
import { AppError } from '#/core/error';
import { preconditionWhere, requireNoWriteBetween, requirePreconditionsChecked } from '#/core/preconditions';
import { resolveServerUpdateOps } from '#/core/stx/resolve-update';
import { tenantWrite } from '#/db/tenant-transaction';
import { requestOrganizationWhere } from '#/db/utils/request-organization';
import { servedRow } from '#/db/utils/served-columns';
import { updateStamps } from '#/db/utils/stamps';
import { dispatchMutation } from '#/lib/mutation-bus';
import { withActorRef } from '#/modules/actors/actor-refs';
import { getValidProduct } from '#/permissions/get-valid-product';
import { resolveRowHome } from '#/permissions/product-home';
import type { StxBase } from '#/schemas/sync-transaction-schemas';
import { type EntityModel, getEntityTable, type TrackedModel } from '#/tables';
import { log } from '#/utils/logger';

type UpdatableTable = PgTable & Record<'id' | 'tenantId' | 'organizationId' | 'updatedAt', PgColumn>;

type ProductWrite = { entityType: ProductEntityType; table: UpdatableTable; entity: EntityModel<ProductEntityType> };

/**
 * Writes `ops` to a product row the enclosing transaction holds locked; `columns` go beside `ops`, outside the field clock.
 * @returns The row as written, or as stored when nothing changed, and whether it wrote.
 * @throws AppError 404 when the row left the request's tenant and organization; 412 when a write landed after the precondition check.
 */
export async function writeServerUpdate(
  txCtx: ActorContext,
  { entityType, table, entity }: ProductWrite,
  ops: Record<string, unknown>,
  stx: StxBase | undefined,
  columns: Record<string, unknown> = {},
) {
  const resolved = resolveServerUpdateOps(entityType, entity, ops, stx);
  if (!resolved.changed) {
    requirePreconditionsChecked(txCtx, entityType);
    return { row: entity, written: false };
  }

  // Drizzle types an update of a generic table loosely: the constraint names every key set.
  const values = { ...resolved.values, ...columns, stx: resolved.stx, ...updateStamps(txCtx.var.actor.id) } as PgUpdateSetSource<UpdatableTable>;
  const [updated] = await txCtx.var.db
    .update(table)
    .set(values)
    .where(and(eq(table.id, entity.id), requestOrganizationWhere(txCtx, table), preconditionWhere(txCtx, table)))
    .returning();
  if (!updated) {
    requireNoWriteBetween(txCtx, entityType, entity.id);
    throw new AppError(404, 'not_found', 'warn', { entityType });
  }
  // `table` is the table of `entityType`, a link the generic signature cannot state.
  const after = updated as TrackedModel<ProductEntityType>;
  await dispatchMutation(txCtx, `${entityType}.updated`, { before: [entity], after: [after], changedFields: [resolved.acceptedFieldNames] });
  return { row: after, written: true };
}

/** The destination's home id, under the key a create item uses (`homeFieldsSchema`), and the move's `stx`. */
type MoveInput = { stx: StxBase } & Record<string, unknown>;

/** App values a move writes beside the ancestor columns; on a shared name the ancestor column wins. */
type MoveValues = (
  txCtx: OrgContext,
  row: EntityModel<ProductEntityType>,
  columns: Record<string, string | null>,
) => Promise<Record<string, unknown>>;

/**
 * Moves a product row the caller may update and may create at the home `input` names.
 * A move writes all its columns under one server timestamp: a replayed move applies whole.
 * @returns The row as the move left it, or as stored when it names the home the row has.
 * @throws AppError 404 for a row or a destination the caller cannot read.
 * @throws AppError 403 for a row the caller may not update or may not create at the destination, a bound row included.
 * @throws AppError 400 for a destination `validateHomeIds` refuses.
 * @throws AppError 412 when a write landed after the precondition check.
 * @public
 */
export async function moveProductOp(ctx: OrgContext, entityType: ProductEntityType, id: string, input: MoveInput, moveValues?: MoveValues) {
  const { stx, ...destination } = input;
  const table: UpdatableTable = getEntityTable(entityType);

  const { row, written } = await tenantWrite(ctx, async (txCtx) => {
    const { entity } = await getValidProduct(txCtx, id, entityType, 'update', { forUpdate: true });
    const placeCtx: OrgContext = { var: { ...ctx.var, db: txCtx.var.db } };
    const { columns } = await resolveRowHome(placeCtx, entityType, destination, entity);

    const ops = { ...(await moveValues?.(placeCtx, entity, columns)), ...columns };
    return writeServerUpdate(txCtx, { entityType, table, entity }, ops, stx);
  });

  if (written) log.info('Product moved', { entityType, id });
  return withActorRef(ctx, servedRow(table, row));
}
