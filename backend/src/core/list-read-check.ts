// review:unreviewed

import { hierarchy } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import { AppError } from '#/core/error';
import { checksAuthoringRules } from '#/core/openapi-validation';
import { ambientRequest } from '#/utils/logger';

/** The product and channel types each request read through a readable-rows filter, kept where routes are written and tested. */
const readTypes = new WeakMap<object, Set<string>>();

/** Notes that this request reads rows of `entityType` through a readable-rows filter. */
export const recordReadableRows = (entityType: string): void => {
  const request = checksAuthoringRules ? ambientRequest() : null;
  if (!request) return;
  readTypes.set(request, (readTypes.get(request) ?? new Set<string>()).add(entityType));
};

/**
 * Refuses a list page with product or channel rows of a type the request read through no readable-rows filter.
 * It proves a readable-rows filter ran for the type, not that the query used its SQL; a row without `entityType` goes unchecked.
 * @throws AppError 500 `server_error` naming the type and its filters.
 */
export const requireReadableRows = (items: unknown[]): void => {
  const request = ambientRequest();
  if (!request) return;
  const filtered = readTypes.get(request);
  for (const item of items) {
    const entityType = isRecord(item) ? item.entityType : undefined;
    if (typeof entityType !== 'string' || filtered?.has(entityType)) continue;
    if (!hierarchy.isProduct(entityType) && !hierarchy.isChannel(entityType)) continue;
    const filters = hierarchy.isProduct(entityType) ? 'listedProductsWhere, ownDraftsWhere or boundRowsWhere' : 'readableChannelsWhere';
    const message = `A list answered ${entityType} rows its request read through no readable-rows filter: read them through ${filters} (backend/src/permissions/readable-rows).`;
    throw new AppError(500, 'server_error', 'error', { entityType, message });
  }
};
