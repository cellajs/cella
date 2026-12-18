// review:unreviewed

import type { ProductEntityType } from 'shared';
import type { OrgContext } from '#/core/context';
import { tenantWrite } from '#/db/tenant-transaction';
import { servedRow, type UnservedColumnsOf } from '#/db/utils/served-columns';
import { type WithActorRefs, withActorRef } from '#/modules/actors/actor-refs';
import { type UpdatableTable, writeServerUpdate } from '#/modules/entities/operations/update-products';
import { getValidProduct } from '#/permissions/get-valid-product';
import { resolveRowHome } from '#/permissions/product-home';
import type { StxBase } from '#/schemas/sync-transaction-schemas';
import { type EntityModel, getEntityTable } from '#/tables';
import { log } from '#/utils/logger';

/** A product row as a server-driven write answers it: its writers as references. */
export type ProductResponse = WithActorRefs<Omit<EntityModel<ProductEntityType>, UnservedColumnsOf<UpdatableTable>>>;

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
 * @public
 */
export async function moveProductOp(
  ctx: OrgContext,
  entityType: ProductEntityType,
  id: string,
  input: MoveInput,
  moveValues?: MoveValues,
): Promise<ProductResponse> {
  const { stx, ...destination } = input;
  const table: UpdatableTable = getEntityTable(entityType);

  const { row, written } = await tenantWrite(ctx, async (txCtx) => {
    const { entity } = await getValidProduct(txCtx, id, entityType, 'update', { forUpdate: true });
    const { columns } = await resolveRowHome(txCtx, entityType, destination, entity);

    const ops = { ...(await moveValues?.(txCtx, entity, columns)), ...columns };
    return writeServerUpdate(txCtx, { entityType, table, entity }, ops, stx);
  });

  if (written) log.info('Product moved', { entityType, id });
  return withActorRef(ctx, servedRow(table, row));
}
