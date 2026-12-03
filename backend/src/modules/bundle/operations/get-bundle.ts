import type { ActorContext } from '#/core/context';
import { servedRow } from '#/db/utils/served-columns';
import { withActorRef } from '#/modules/actors/actor-refs';
import { bundlesTable } from '#/modules/bundle/bundle-db';
import { getValidProduct } from '#/permissions/get-valid-product';

/**
 * One bundle the caller may read, with its writers resolved: only its creator reads it.
 * @throws AppError 404 when the row is missing, deleted, outside the request or another actor's.
 */
export async function getBundleOp(ctx: ActorContext, id: string) {
  const { entity } = await getValidProduct(ctx, id, 'bundle', 'read');
  return withActorRef(ctx, servedRow(bundlesTable, entity));
}
