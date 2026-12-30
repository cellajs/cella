// review:unreviewed

import type { ProductEntityType } from 'shared';
import type { OrgContext } from '#/core/context';
import { tenantWrite } from '#/db/tenant-transaction';
import { type ProductResponse, toProductResponse } from '#/modules/entities/operations/to-product-response';
import { type UpdatableTable, writeServerUpdate } from '#/modules/entities/operations/update-products';
import { getValidProduct } from '#/permissions/get-valid-product';
import { resolveRowHome } from '#/permissions/product-home';
import { type EntityModel, getEntityTable } from '#/tables';
import { log } from '#/utils/logger';

/** Optional callback producing extra column updates; resolved ancestor columns take precedence on conflict. */
type MoveValues = (
  txCtx: OrgContext,
  row: EntityModel<ProductEntityType>,
  columns: Record<string, string | null>,
) => Promise<Record<string, unknown>>;

/**
 * Moves a product row to the home channel that the ids of `destination` (`homeFieldsSchema`) specify, checking update permission on the row and create permission at the destination.
 * @throws AppError 400 (invalid home ids), 403 (update or create denied), or 404 (row or destination unreadable).
 * @public
 */
export async function moveProductOp(
  ctx: OrgContext,
  entityType: ProductEntityType,
  id: string,
  destination: Record<string, unknown>,
  moveValues?: MoveValues,
): Promise<ProductResponse> {
  const table: UpdatableTable = getEntityTable(entityType);

  const { row, written } = await tenantWrite(ctx, async (txCtx) => {
    const { entity } = await getValidProduct(txCtx, id, entityType, 'update', { forUpdate: true });
    const { columns } = await resolveRowHome(txCtx, entityType, destination, entity);

    const ops = { ...(await moveValues?.(txCtx, entity, columns)), ...columns };
    return writeServerUpdate(txCtx, { entityType, table, entity }, ops);
  });

  if (written) log.info('Product moved', { entityType, id });
  return toProductResponse(ctx, table, row);
}
