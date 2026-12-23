// review:unreviewed

import type { ProductEntityType } from 'shared';
import type { ActorContext } from '#/core/context';
import { requestOrganizationId } from '#/db/utils/request-organization';
import { partitionByPermission } from '#/permissions/split-by-permission';

/**
 * Filters `ids` to lowercase rows in the request's organization that the writer can read, preserving order and deduplicating.
 * @param held - Ids already stored on the host row (kept without re-checking); pass `[]` on create.
 * @throws AppError 500 if `tenantGuard` or `orgGuard` did not run.
 */
export const filterExistingProductIds = async (
  ctx: ActorContext,
  { entityType, ids, held }: { entityType: ProductEntityType; ids: string[]; held: readonly string[] },
) => {
  // Postgres uuid columns match case-insensitively and return lowercase.
  const stored = [...new Set(ids.map((id) => id.toLowerCase()))];
  const kept = new Set(held.map((id) => id.toLowerCase()));
  const unheld = stored.filter((id) => !kept.has(id));
  if (unheld.length) {
    // Assert org context; hosts may only reference rows in their own organization.
    requestOrganizationId(ctx, entityType);
    for (const id of (await partitionByPermission(ctx, 'read', entityType, unheld)).allowedIds) kept.add(id);
  }
  return stored.filter((id) => kept.has(id));
};
