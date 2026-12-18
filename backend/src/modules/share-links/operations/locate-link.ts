// review:unreviewed

import type { ProductEntityType } from 'shared';
import { type ProductRowLocation, productLocationOf } from 'shared/product-location';
import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { tenantRead } from '#/db/tenant-transaction';
import { findLinkedRows } from '#/modules/share-links/share-links-queries';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { getValidProduct } from '#/permissions/get-valid-product';

interface LinkedRow {
  organizationId: string;
  entityType: ProductEntityType;
  id: string;
}

/** The row as the caller reads it in its own tenant; undefined for an organization or a row the caller does not read. */
const readLinkedRow = async (ctx: UserContext, { organizationId, entityType, id }: LinkedRow) => {
  try {
    return await tenantRead(
      ctx,
      async (readCtx) => {
        // `getValidProduct` takes the context `tenantGuard` and `orgGuard` set, which this route builds per row.
        const tenant = await loadTenant(readCtx.var.tenantId);
        if (!tenant) return undefined;
        const { entity } = await getValidProduct({ var: { ...readCtx.var, organizationId, tenant } }, id, entityType, 'read');
        return entity;
      },
      { organizationId },
    );
  } catch (error) {
    if (error instanceof AppError && error.status === 404) return undefined;
    throw error;
  }
};

/**
 * Where the row of a link code sits, for a caller who reads that row.
 * @throws AppError 404 `not_found` for a code no row holds and for a row the caller does not read: one answer for both.
 */
export const locateLinkOp = async (ctx: UserContext, code: string): Promise<ProductRowLocation> => {
  for (const linked of await findLinkedRows(ctx, code)) {
    const row = await readLinkedRow(ctx, linked);
    if (row) return productLocationOf(linked.entityType, row);
  }
  throw new AppError(404, 'not_found', 'warn');
};
