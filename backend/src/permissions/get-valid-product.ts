// review:unreviewed

import { boundHostIdOf, checkAccess, type EntityActionType, type ProductEntityType, rowToCheck } from 'shared';
import type { GuardVariables, TenantDbContext, TenantOrgIdsContext } from '#/core/context';
import { AppError } from '#/core/error';
import { type PreconditionContext, requirePreconditions } from '#/core/preconditions';
import { baseDb } from '#/db/db';
import { tenantRead } from '#/db/tenant-transaction';
import { requestOrganization } from '#/db/utils/request-organization';
import { resolveEntity } from '#/modules/entities/entities-queries';
import { type AccessContext, accessFrom } from '#/permissions/access';
import { type ArchiveContext, requireUnarchived } from '#/permissions/archive';
import { findBoundHosts, lockBoundHostsOf } from '#/permissions/bound-hosts';
import type { EntityModel } from '#/tables';

export interface ValidProductResult<K extends ProductEntityType> {
  entity: EntityModel<K>;
}

/**
 * Checks `action` on a product; no caller reaches a row outside the request's organization.
 * The tenant and organization checks repeat RLS: the answer is the same with RLS bypassed.
 * A write of the row passes `forUpdate` in its own transaction: no other write commits between this read and the
 * write, which its `before`, its field clock and the request's preconditions each rest on.
 * `ignoreArchive` skips the archive check, only for ending a share: an archive must not keep a share open.
 * @throws AppError 404 when the product is not found or the caller may not read it.
 * @throws AppError 403 `channel_archived` when its home channel, or one above it, is archived and `action` is no read.
 * @throws AppError 403 `forbidden` when the caller reads it but may not perform `action`.
 */
export const getValidProduct = async <K extends ProductEntityType>(
  ctx: TenantDbContext & TenantOrgIdsContext & AccessContext & PreconditionContext & ArchiveContext & { var: Pick<GuardVariables, 'actor'> },
  id: string,
  entityType: K,
  action: Exclude<EntityActionType, 'create'>,
  { forUpdate = false, ignoreArchive = false }: { forUpdate?: boolean; ignoreArchive?: boolean } = {},
): Promise<ValidProductResult<K>> => {
  // The ids come from tenantGuard + orgGuard, or from `tenantRead` with an `organizationId`; a context without them is a bug, not a request error.
  const { tenantId, organizationId } = requestOrganization(ctx, entityType);

  // A lock ends with its transaction, and the read below opens a read-only transaction of its own.
  if (forUpdate && ctx.var.db === baseDb) throw new Error('getValidProduct: forUpdate needs the transaction of the write it guards');

  const entity = await tenantRead(ctx, async (readCtx) => {
    if (forUpdate) await lockBoundHostsOf(readCtx, entityType, [id]);
    return resolveEntity(readCtx, { entityType, identifier: id, tenantId, forUpdate });
  });

  // Missing, foreign and unreadable rows answer one 404: no row's existence is revealed outside its organization.
  const notFound = () => new AppError(404, 'not_found', 'warn', { entityType });
  if (!entity || entity.organizationId !== organizationId) throw notFound();

  const row = rowToCheck(entityType, entity);
  const access = accessFrom(ctx);

  // A bound row is decided through its host row, read here.
  const hostId = boundHostIdOf(row);
  const host = hostId ? ((await tenantRead(ctx, (readCtx) => findBoundHosts(readCtx, [row]))).get(hostId) ?? null) : null;
  const allows = (asked: EntityActionType) => checkAccess(access, asked, row, host).allowed;

  // An unreadable row answers 404 too: a 403 would confirm the id.
  if (!allows('read')) throw notFound();
  if (!ignoreArchive) requireUnarchived(ctx, action, row);
  if (action !== 'read' && !allows(action)) {
    throw new AppError(403, 'forbidden', 'warn', { entityType, meta: { action } });
  }
  requirePreconditions(ctx, entityType, entity, { action, locked: forUpdate });

  return { entity };
};
