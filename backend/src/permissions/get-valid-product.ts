import { boundHostIdOf, buildSubjectFromEntity, checkAccess, draftVisibleTo, type EntityActionType, type ProductEntityType } from 'shared';
import type { ActorContext } from '#/core/context';
import { AppError } from '#/core/error';
import { checkPreconditions } from '#/core/preconditions';
import { baseDb } from '#/db/db';
import { tenantRead } from '#/db/tenant-context';
import { requestScope } from '#/db/utils/request-scope';
import { resolveEntity } from '#/modules/entities/entities-queries';
import { accessFrom } from '#/permissions/access';
import { assertNotArchived } from '#/permissions/archive';
import { findBoundHosts, lockBoundHostsOf } from '#/permissions/bound-hosts';
import type { EntityModel } from '#/tables';

export interface ValidProductResult<K extends ProductEntityType> {
  entity: EntityModel<K>;
}

/**
 * Checks whether the user may perform `action` on a product entity resolved by `id`. Every product carries `tenantId`
 * and `organizationId`, and the row must match the request scope set by the guard chain, so the answer is the same
 * with RLS bypassed. System-admin bypass sits inside `checkAccess` and never widens that scope.
 *
 * `forUpdate` locks the row until the caller's transaction ends. An update that merges its change with the stored row
 * (field timestamps, list deltas) reads it this way: without the lock two overlapping updates each merge with the row
 * the other is about to replace, and the later write drops what the earlier one merged. `ignoreArchive` skips the
 * archive check: for ending a share, which an archive must not keep open.
 * @throws AppError 404 when the product is not found or the caller may not read it.
 * @throws AppError 403 `channel_archived` when its home channel, or one above it, is archived and `action` is no read.
 * @throws AppError 403 `forbidden` when the caller reads it but may not perform `action`.
 */
export const getValidProduct = async <K extends ProductEntityType>(
  ctx: ActorContext,
  id: string,
  entityType: K,
  action: Exclude<EntityActionType, 'create'>,
  { forUpdate = false, ignoreArchive = false }: { forUpdate?: boolean; ignoreArchive?: boolean } = {},
): Promise<ValidProductResult<K>> => {
  // Product routes run behind tenantGuard + orgGuard; a route defined without them is a bug, not a request error.
  const { tenantId, organizationId } = requestScope(ctx, entityType);

  // A lock lasts as long as its transaction, and the read below opens a read-only one of its own.
  if (forUpdate && ctx.var.db === baseDb) throw new Error('getValidProduct: forUpdate needs the transaction of the write it guards');

  const entity = await tenantRead(ctx, async (readCtx) => {
    if (forUpdate) await lockBoundHostsOf(readCtx, entityType, [id]);
    return resolveEntity(readCtx, { entityType, identifier: id, tenantId, forUpdate });
  });

  // Missing, soft-deleted, foreign-tenant, foreign-organization and invisible-draft rows all read
  // as the same 404, so a row's existence is never revealed outside its scope.
  const notFound = () => new AppError(404, 'not_found', 'warn', { entityType });
  if (!entity || entity.tenantId !== tenantId || entity.organizationId !== organizationId || !draftVisibleTo(entity, ctx.var.actor.id)) {
    throw notFound();
  }

  // The entity doubles as `row`, so row conditions evaluate from real row data.
  const subject = buildSubjectFromEntity(entityType, entity);
  const access = accessFrom(ctx);

  // A bound row is decided through its host row, read here.
  const hostId = boundHostIdOf(subject);
  const host = hostId ? ((await tenantRead(ctx, (readCtx) => findBoundHosts(readCtx, [subject]))).get(hostId) ?? null) : null;
  const allows = (asked: EntityActionType) => checkAccess(access, asked, subject, host).allowed;

  // A row the caller may not read reads as missing too: a 403 would confirm the id. 403 is for an action denied on a
  // row the caller reads.
  if (!allows('read')) throw notFound();
  if (!ignoreArchive) assertNotArchived(ctx, action, subject);
  if (action !== 'read' && !allows(action)) {
    throw new AppError(403, 'forbidden', 'warn', { entityType, meta: { action } });
  }
  checkPreconditions(ctx, entityType, entity);

  return { entity };
};
