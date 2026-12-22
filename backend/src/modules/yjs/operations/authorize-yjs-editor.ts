// review:unreviewed

import type { ProductEntityType, YjsDocRef } from 'shared';
import type { OrgContext } from '#/core/context';
import { AppError } from '#/core/error';
import { getYjsMaterializer } from '#/modules/yjs/yjs-materializers';
import { getValidProduct } from '#/permissions/get-valid-product';

interface AuthorizeYjsEditorOpts {
  entityType: ProductEntityType;
  entityId: string;
}

/**
 * Returns the document reference of an entity the caller may collaboratively edit, read from the row and never the request.
 * @throws AppError 404 for a type without a Yjs materializer, a missing or soft-deleted row, or a row outside the request's tenant and organization.
 * @throws AppError 403 for a row the caller may read but not update.
 */
export async function authorizeYjsEditor(ctx: OrgContext, { entityType, entityId }: AuthorizeYjsEditorOpts): Promise<YjsDocRef> {
  if (!getYjsMaterializer(entityType)) throw new AppError(404, 'not_found', 'warn', { entityType });
  const { entity } = await getValidProduct(ctx, entityId, entityType, 'update');
  return { entityType, entityId: entity.id, tenantId: entity.tenantId, organizationId: entity.organizationId };
}
