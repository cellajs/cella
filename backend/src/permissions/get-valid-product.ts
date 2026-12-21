// review:unreviewed

import { checkAccess, type EntityActionType, type ProductEntityType, rowToCheck } from 'shared';
import type { GuardVariables, TenantDbContext, TenantOrgIdsContext } from '#/core/context';
import { AppError } from '#/core/error';
import { type PreconditionContext, requirePreconditions } from '#/core/preconditions';
import { baseDb } from '#/db/db';
import { tenantRead } from '#/db/tenant-transaction';
import { requestOrganization } from '#/db/utils/request-organization';
import { resolveEntity } from '#/modules/entities/entities-queries';
import { type AccessContext, accessFrom } from '#/permissions/access';
import { type ArchiveContext, requireUnarchived } from '#/permissions/archive';
import type { EntityModel } from '#/tables';

export interface ValidProductResult<K extends ProductEntityType> {
  entity: EntityModel<K>;
}

/**
 * Resolves a product within the request's organization and authorizes `action`.
 * Pass `forUpdate` inside a write transaction to lock the row for preconditions and field clocks; `ignoreArchive` is only for ending shares.
 * @throws AppError 404 (missing, out-of-organization, or unreadable), 403 `channel_archived`, or 403 `forbidden`.
 */
export const getValidProduct = async <K extends ProductEntityType>(
  ctx: TenantDbContext & TenantOrgIdsContext & AccessContext & PreconditionContext & ArchiveContext & { var: Pick<GuardVariables, 'actor'> },
  id: string,
  entityType: K,
  action: Exclude<EntityActionType, 'create'>,
  { forUpdate = false, ignoreArchive = false }: { forUpdate?: boolean; ignoreArchive?: boolean } = {},
): Promise<ValidProductResult<K>> => {
  const { tenantId, organizationId } = requestOrganization(ctx, entityType);

  // Row locks require an active write transaction; `tenantRead` would otherwise open a short-lived read transaction.
  if (forUpdate && ctx.var.db === baseDb) throw new Error('getValidProduct: forUpdate needs the transaction of the write it guards');

  const entity = await tenantRead(ctx, (readCtx) => resolveEntity(readCtx, { entityType, identifier: id, tenantId, forUpdate }));

  // Return 404 for missing, foreign, and unreadable rows to avoid leaking row existence.
  const notFound = () => new AppError(404, 'not_found', 'warn', { entityType });
  if (!entity || entity.organizationId !== organizationId) throw notFound();

  const row = rowToCheck(entityType, entity);
  const access = accessFrom(ctx);

  const allows = (asked: EntityActionType) => checkAccess(access, asked, row).allowed;

  if (!allows('read')) throw notFound();
  if (!ignoreArchive) requireUnarchived(ctx, action, row);
  if (action !== 'read' && !allows(action)) {
    throw new AppError(403, 'forbidden', 'warn', { entityType, meta: { action } });
  }
  requirePreconditions(ctx, entityType, entity, { action, locked: forUpdate });

  return { entity };
};
