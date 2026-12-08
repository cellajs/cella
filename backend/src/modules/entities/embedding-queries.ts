import type { ProductEntityType } from 'shared';
import type { ActorContext } from '#/core/context';
import { requestScope } from '#/db/utils/request-scope';
import { partitionByPermission } from '#/permissions/split-by-permission';

/**
 * Out of `ids`, the ones that name a live row of `entityType` in the request's organization that the writer reads, in
 * the order given, once each: what a host row may store in an id array column (`appConfig.productEmbeddings`). The read
 * is the engine's, as `getValidProduct` decides it: the writer's own drafts stay, and so does a bound row whose host the
 * writer reads. An unknown, deleted, out-of-scope or unreadable id is left out: a host never names, or answers with the
 * fields of, a row its writer cannot read. Runs on the connection it is handed: a host write calls it inside its
 * tenant transaction.
 * @throws AppError 500 on a context without `tenantGuard` and `orgGuard`.
 */
export const filterExistingProductIds = async (ctx: ActorContext, { entityType, ids }: { entityType: ProductEntityType; ids: string[] }) => {
  if (ids.length === 0) return [];
  // The request's organization scopes the read: a host names no row its organization does not hold.
  requestScope(ctx, entityType);
  const { allowedIds } = await partitionByPermission(ctx, 'read', entityType, ids);
  return allowedIds;
};
