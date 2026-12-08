import type { ProductEntityType } from 'shared';
import type { ActorContext } from '#/core/context';
import { requestOrganization } from '#/db/utils/request-organization';
import { partitionByPermission } from '#/permissions/split-by-permission';

/**
 * Out of `ids`, the ones that name a live row of `entityType` in the request's organization that the writer reads, in
 * the order given, once each, in the letter case the database stores: what a host row may store in an id array column
 * (`appConfig.productEmbeddings`). The read is the engine's, as `getValidProduct` decides it: the writer's own drafts
 * stay, and so does a bound row whose host the writer reads. An unknown, deleted, out-of-scope or unreadable id is left
 * out: a host never names, or answers with the fields of, a row its writer cannot read. An id of `held`, the ids the
 * stored host row holds, stays unread: the writer leaves it as another writer put it. Runs on the connection it is
 * handed: a host write calls it inside its tenant transaction.
 * @throws AppError 500 on a context without `tenantGuard` and `orgGuard`.
 */
export const filterExistingProductIds = async (
  ctx: ActorContext,
  { entityType, ids, held = [] }: { entityType: ProductEntityType; ids: string[]; held?: readonly string[] },
) => {
  // A uuid column matches an id in any letter case and answers it in lowercase.
  const stored = [...new Set(ids.map((id) => id.toLowerCase()))];
  const kept = new Set(held.map((id) => id.toLowerCase()));
  const unheld = stored.filter((id) => !kept.has(id));
  if (unheld.length) {
    // The request's organization scopes the read: a host names no row its organization does not hold.
    requestOrganization(ctx, entityType);
    for (const id of (await partitionByPermission(ctx, 'read', entityType, unheld)).allowedIds) kept.add(id);
  }
  return stored.filter((id) => kept.has(id));
};
