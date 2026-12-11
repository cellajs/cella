// review status:unreviewed

import type { ActorContext } from '#/core/context';
import { AppError } from '#/core/error';
import { servedRow } from '#/db/utils/served-columns';
import { withActorRef } from '#/modules/actors/actor-refs';
import { bundlesTable } from '#/modules/bundle/bundle-db';
import { getValidProduct } from '#/permissions/get-valid-product';

/**
 * A bundle the caller created and may read; no one else reads it.
 * @throws AppError 404 for another actor's bundle, as for a missing one, and what `getValidProduct` throws.
 */
export async function getOwnBundle(ctx: ActorContext, id: string, options?: { forUpdate?: boolean }) {
  const { entity } = await getValidProduct(ctx, id, 'bundle', 'read', options);
  if (entity.createdBy !== ctx.var.actor.id) throw new AppError(404, 'not_found', 'warn', { entityType: 'bundle' });
  return entity;
}

/**
 * One bundle the caller created, with its writers resolved.
 * @throws AppError 404 when the row is missing, deleted, outside the request or another actor's.
 */
export async function getBundleOp(ctx: ActorContext, id: string) {
  return withActorRef(ctx, servedRow(bundlesTable, await getOwnBundle(ctx, id)));
}
