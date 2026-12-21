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

/** Product response returned by server-driven writes with hydrated actor refs. */
export type ProductResponse = WithActorRefs<Omit<EntityModel<ProductEntityType>, UnservedColumnsOf<UpdatableTable>>>;

/** Move payload containing destination home id fields (`homeFieldsSchema`) and `stx`. */
type MoveInput = { stx: StxBase } & Record<string, unknown>;

/** Optional callback producing extra column updates; resolved ancestor columns take precedence on conflict. */
type MoveValues = (
  txCtx: OrgContext,
  row: EntityModel<ProductEntityType>,
  columns: Record<string, string | null>,
) => Promise<Record<string, unknown>>;

/**
 * Moves a product row to the home channel specified in `input`, checking update permission on the row and create permission at the destination.
 * @throws AppError 400 (invalid home ids), 403 (update or create denied), or 404 (row or destination unreadable).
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
