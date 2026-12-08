import { and, eq } from 'drizzle-orm';
import type { PgColumn, PgTable, PgUpdateSetSource } from 'drizzle-orm/pg-core';
import type { ProductEntityType } from 'shared';
import type { ActorContext, OrgContext } from '#/core/context';
import { AppError } from '#/core/error';
import { preconditionWhere, requireNoWriteBetween, requirePreconditionsChecked } from '#/core/preconditions';
import { resolveServerUpdateOps } from '#/core/stx/resolve-update';
import { tenantContext } from '#/db/tenant-context';
import { requestOrganizationWhere } from '#/db/utils/request-organization';
import { servedRow } from '#/db/utils/served-columns';
import { updateStamps } from '#/db/utils/stamps';
import { dispatchMutation } from '#/lib/mutation-bus';
import { withActorRef } from '#/modules/actors/actor-refs';
import { getValidProduct } from '#/permissions/get-valid-product';
import { resolvePlacement } from '#/permissions/product-placement';
import type { StxBase } from '#/schemas/sync-transaction-schemas';
import { type EntityModel, getEntityTable, type TrackedModel } from '#/tables';
import { log } from '#/utils/logger';

type UpdatableTable = PgTable & Record<'id' | 'tenantId' | 'organizationId' | 'updatedAt', PgColumn>;

type ProductWrite = { entityType: ProductEntityType; table: UpdatableTable; entity: EntityModel<ProductEntityType> };

/**
 * Writes `ops` to a product row the caller holds locked, through the product's update path: one server HLC, the write's
 * stamps, `<type>.updated` with the fields it changed. `columns` go beside them, outside the field clock. Nothing when
 * `ops` leave the row as stored.
 * @returns The row as written, or as stored when nothing changed, and whether it wrote.
 * @throws AppError 404 when the row left the request scope; 412 when a write landed after the precondition check.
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

/** A move's body: the destination's home id, under the name a create item gives it (`placementFieldsSchema`), and its `stx`. */
type MoveInput = { stx: StxBase } & Record<string, unknown>;

/**
 * App values a move writes beside the ancestor columns, from the row as stored and its new columns: a relation that
 * names a row of the old home. The ancestor columns win over a value of the same name.
 */
type MoveValues = (
  txCtx: OrgContext,
  row: EntityModel<ProductEntityType>,
  columns: Record<string, string | null>,
) => Promise<Record<string, unknown>>;

/**
 * Moves a product row the caller may update to the home `input` names, for the `~move` custom method of an app product
 * whose rows change channel. The destination is decided as a create there (`resolvePlacement`), and the write changes
 * the ancestor columns and the values `moveValues` returns, under one server timestamp: a replayed move lands whole.
 * @returns The row as the move left it, or as stored when it names the home the row has.
 * @throws AppError 404 for a row or a destination the caller cannot read; 403 for a row they may not update, or a
 * destination they may not create it in (a bound row, which lives where its host does, among them); 400 for a
 * destination `validatePlacement` refuses; 412 when a write landed after the precondition check.
 * @public
 */
export async function moveProductOp(ctx: OrgContext, entityType: ProductEntityType, id: string, input: MoveInput, moveValues?: MoveValues) {
  const { stx, ...destination } = input;
  const table: UpdatableTable = getEntityTable(entityType);

  const { row, written } = await tenantContext(ctx, async (txCtx) => {
    const { entity } = await getValidProduct(txCtx, id, entityType, 'update', { forUpdate: true });
    const placeCtx: OrgContext = { var: { ...ctx.var, db: txCtx.var.db } };
    const { columns } = await resolvePlacement(placeCtx, entityType, destination, entity);

    const ops = { ...(await moveValues?.(placeCtx, entity, columns)), ...columns };
    return writeServerUpdate(txCtx, { entityType, table, entity }, ops, stx);
  });

  if (written) log.info('Product moved', { entityType, id });
  return withActorRef(ctx, servedRow(table, row));
}
