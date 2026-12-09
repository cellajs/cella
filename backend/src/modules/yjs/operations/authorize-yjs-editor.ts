import type { ProductEntityType } from 'shared';
import { checkAccess, rowToCheck, type YjsDocRef } from 'shared';
import type { ActorContext, OrgContext } from '#/core/context';
import { AppError } from '#/core/error';
import type { HandedRow } from '#/lib/mutation-bus';
import { yjsMaterializeWindow } from '#/modules/yjs/helpers/materialize-window';
import { accessFrom, withoutSystemAdmin } from '#/permissions/access';
import { getValidProduct } from '#/permissions/get-valid-product';

/** Whether a row the caller may update takes collaborative edits now. */
export type YjsEditable = (ctx: OrgContext, entity: HandedRow<ProductEntityType>) => boolean | Promise<boolean>;

const editableChecks = new Map<ProductEntityType, YjsEditable>();

/** Refuses Yjs and API writes to the description of an `entityType` row `editable` closes, judged on the stored row before the write. */
export function registerYjsEditable(entityType: ProductEntityType, editable: YjsEditable): void {
  editableChecks.set(entityType, editable);
}

const inOrganization = (ctx: ActorContext): ctx is OrgContext => !!ctx.var.organization && !!ctx.var.organizationId;

/**
 * Refuses a description write to a row a `registerYjsEditable` check closes, except the relay's write of its window's row.
 * @param stored The row as stored before the write, which the check judges; undefined is refused.
 * @throws AppError 403 for a closed or missing row, or a writer outside an organization's context.
 */
export const requireDescriptionEditable = async (
  ctx: ActorContext,
  entityType: ProductEntityType,
  stored: HandedRow<ProductEntityType> | undefined,
): Promise<void> => {
  const editable = editableChecks.get(entityType);
  if (!editable || (stored && stored.id === yjsMaterializeWindow.getStore()?.entityId)) return;
  if (!stored || !inOrganization(ctx) || !(await editable(ctx, stored))) {
    throw new AppError(403, 'forbidden', 'warn', { entityType, meta: { action: 'update' } });
  }
};

interface AuthorizeYjsEditorOpts {
  entityType: ProductEntityType;
  entityId: string;
}

/**
 * Returns the document reference of an entity the caller may collaboratively edit, read from the row and never the request.
 * @throws AppError 404 for a missing or soft-deleted row, or a row outside the request's tenant and organization.
 * @throws AppError 403 for a row the caller may read but not update, or one a `registerYjsEditable` check closes.
 * @throws AppError 403 for a system admin whose memberships do not grant update: the relay has no admin bypass either.
 */
export async function authorizeYjsEditor(ctx: OrgContext, { entityType, entityId }: AuthorizeYjsEditorOpts): Promise<YjsDocRef> {
  const { entity } = await getValidProduct(ctx, entityId, entityType, 'update');

  const access = accessFrom(ctx);
  const row = rowToCheck(entityType, entity);
  const editable = editableChecks.get(entityType);
  if ('visitor' in access || !checkAccess(withoutSystemAdmin(access), 'update', row).allowed || (editable && !(await editable(ctx, entity)))) {
    throw new AppError(403, 'forbidden', 'warn', { entityType, meta: { action: 'update' } });
  }

  return { entityType, entityId: entity.id, tenantId: entity.tenantId, organizationId: entity.organizationId };
}
