// review:unreviewed

import type { ProductEntityType } from 'shared';
import type { ActorContext } from '#/core/context';
import { requestOrganization } from '#/db/utils/request-organization';
import { partitionByPermission } from '#/permissions/split-by-permission';

/**
 * The `ids` of rows in the request's organization that the writer reads, in the given order, once each, in lowercase.
 * A host gains no id its writer cannot read; an id in `held`, which the stored host row holds, is kept unchecked.
 * @param held the ids the stored host row holds: an update passes the stored array, a create passes `[]`.
 * @throws AppError 500 on a context without `tenantGuard` and `orgGuard`.
 */
export const filterExistingProductIds = async (
  ctx: ActorContext,
  { entityType, ids, held }: { entityType: ProductEntityType; ids: string[]; held: readonly string[] },
) => {
  // A uuid column matches an id in any letter case and answers it in lowercase.
  const stored = [...new Set(ids.map((id) => id.toLowerCase()))];
  const kept = new Set(held.map((id) => id.toLowerCase()));
  const unheld = stored.filter((id) => !kept.has(id));
  if (unheld.length) {
    // The request's organization limits the read: a host names only rows its organization holds.
    requestOrganization(ctx, entityType);
    for (const id of (await partitionByPermission(ctx, 'read', entityType, unheld)).allowedIds) kept.add(id);
  }
  return stored.filter((id) => kept.has(id));
};
