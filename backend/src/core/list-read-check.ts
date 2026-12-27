// review:unreviewed

import { hierarchy } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import { AppError } from '#/core/app-error';
import { checksAuthoringRules } from '#/core/openapi-validation';
import { ambientRequest } from '#/utils/logger';

/** The product and channel types each request read through a readable-rows filter, kept where routes are written and tested. */
const readTypes = new WeakMap<object, Set<string>>();

/** Notes that this request reads rows of `entityType` through a readable-rows filter. */
export const noteReadableRows = (entityType: string): void => {
  const request = checksAuthoringRules ? ambientRequest() : null;
  if (!request) return;
  readTypes.set(request, (readTypes.get(request) ?? new Set<string>()).add(entityType));
};

/**
 * Rejects a list page containing product or channel rows whose type bypassed readable-rows filtering.
 * Verifies a filter ran for the type (not that the query applied its SQL); rows without `entityType` are skipped.
 * @throws AppError 500 `server_error` identifying the type and required filter.
 */
export const requireReadableRows = (items: unknown[]): void => {
  const request = ambientRequest();
  if (!request) return;
  const filtered = readTypes.get(request);
  for (const item of items) {
    const entityType = isRecord(item) ? item.entityType : undefined;
    if (typeof entityType !== 'string' || filtered?.has(entityType)) continue;
    if (!hierarchy.isProduct(entityType) && !hierarchy.isChannel(entityType)) continue;
    const filters = hierarchy.isProduct(entityType) ? 'listedProductsWhere or ownDraftsWhere' : 'readableChannelsWhere';
    const message = `A list returned ${entityType} rows its request read through no readable-rows filter: read them through ${filters} (backend/src/permissions/readable-rows).`;
    throw new AppError(500, 'server_error', 'error', { entityType, message });
  }
};
