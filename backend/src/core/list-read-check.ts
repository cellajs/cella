import { hierarchy } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import { AppError } from '#/core/error';
import { checksAuthoringRules } from '#/core/openapi-validation';
import { ambientRequest } from '#/utils/logger';

/** The product and channel types each request read through a read builder, kept where routes are written and tested. */
const builtTypes = new WeakMap<object, Set<string>>();

/** Notes that this request reads rows of `entityType` through a read builder. */
export const recordListRead = (entityType: string): void => {
  const request = checksAuthoringRules ? ambientRequest() : null;
  if (!request) return;
  builtTypes.set(request, (builtTypes.get(request) ?? new Set<string>()).add(entityType));
};

/**
 * Refuses a list page whose items carry a product or channel `entityType` that its request read through no builder
 * (`listedProductsWhere`, `ownDraftsWhere`, `boundRowsWhere`, `readableChannelsWhere`): the authoring check
 * `readListPage` runs in development and tests. It tells that a builder ran for the type, never that the query used its
 * SQL, and a page of projections without `entityType` escapes it.
 * @throws AppError 500 `server_error` naming the type and its builder.
 */
export const requireReadBuilder = (items: unknown[]): void => {
  const request = ambientRequest();
  if (!request) return;
  const built = builtTypes.get(request);
  for (const item of items) {
    const entityType = isRecord(item) ? item.entityType : undefined;
    if (typeof entityType !== 'string' || built?.has(entityType)) continue;
    if (!hierarchy.isProduct(entityType) && !hierarchy.isChannel(entityType)) continue;
    const builder = hierarchy.isProduct(entityType) ? 'listedProductsWhere, ownDraftsWhere or boundRowsWhere' : 'readableChannelsWhere';
    const message = `A list answered ${entityType} rows its request read through no read builder: read them through ${builder} (backend/src/permissions/readable-rows).`;
    throw new AppError(500, 'server_error', 'error', { entityType, message });
  }
};
