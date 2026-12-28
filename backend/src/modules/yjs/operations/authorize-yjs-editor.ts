// review:unreviewed

import type { YjsDocKey } from 'shared';
import { AppError } from '#/core/app-error';
import type { OrgContext } from '#/core/context';
import { getYjsMaterializer } from '#/modules/yjs/yjs-materializers';
import { getValidProduct } from '#/permissions/get-valid-product';

/**
 * Returns the document reference of an entity the caller may collaboratively edit, read from the row and never the request.
 * @throws AppError 404 for a type without a Yjs materializer, a missing or soft-deleted row, or a row outside the request's tenant and organization.
 * @throws AppError 403 for a row the caller may read but not update.
 */
export async function authorizeYjsEditor(ctx: OrgContext, { entityType, entityId }: Pick<YjsDocKey, 'entityType' | 'entityId'>): Promise<YjsDocKey> {
  if (!getYjsMaterializer(entityType)) throw new AppError(404, 'not_found', 'warn', { entityType });
  const { entity } = await getValidProduct(ctx, entityId, entityType, 'update');
  return { entityType, entityId: entity.id, organizationId: entity.organizationId };
}
