// review:unreviewed

import type { ActorContext } from '#/core/context';
import { servedRow } from '#/db/utils/served-columns';
import { withActorRef } from '#/modules/actors/actor-refs';
import { bundlesTable } from '#/modules/bundle/bundle-db';
import type { BundleResponse } from '#/modules/bundle/bundle-schema';
import { getValidProduct } from '#/permissions/get-valid-product';

/**
 * One bundle the caller may read, with its writers resolved.
 * @throws AppError 404 when the row is missing, deleted, outside the request or unreadable to the caller.
 */
export async function getBundleOp(ctx: ActorContext, id: string): Promise<BundleResponse> {
  const { entity } = await getValidProduct(ctx, id, 'bundle', 'read');
  return withActorRef(ctx, servedRow(bundlesTable, entity));
}
