import type { ProductEntityType } from 'shared';
import { buildSubjectFromEntity, checkAccess, type YjsDocScope } from 'shared';
import type { ActorContext, OrgContext } from '#/core/context';
import { AppError } from '#/core/error';
import { onBackendModuleRegister } from '#/lib/module';
import { resolveEntity } from '#/modules/entities/entities-queries';
import { accessFrom, withoutSystemAdmin } from '#/permissions/access';
import { getValidProduct } from '#/permissions/get-valid-product';
import type { EntityModel } from '#/tables';

/** Whether a row the caller may update takes collaborative edits now, such as a submission before its deadline. */
export type YjsEditable = (ctx: OrgContext, entity: EntityModel<ProductEntityType>) => boolean | Promise<boolean>;

const editableChecks = new Map<ProductEntityType, YjsEditable>();

onBackendModuleRegister((module) => {
  if (module.productEntity && module.yjsEditable) editableChecks.set(module.productEntity, module.yjsEditable);
});

const inOrganization = (ctx: ActorContext): ctx is OrgContext => !!ctx.var.organization && !!ctx.var.organizationId;

/**
 * Refuses a write of the description of rows that their module's `yjsEditable` closes to the writer now, as the token
 * route refuses their documents: a REST, batch or MCP update honours the closure without its operation repeating it.
 * Each row is read again in the write's transaction, as the token route reads it, only when the module registered a check.
 * @throws AppError 403 for a closed row, and for a write outside an organization's context, which the check reads.
 */
export const assertYjsEditable = async (ctx: ActorContext, entityType: ProductEntityType, ids: string[]): Promise<void> => {
  const editable = editableChecks.get(entityType);
  if (!editable || ids.length === 0) return;
  const refusal = () => new AppError(403, 'forbidden', 'warn', { entityType, meta: { action: 'update' } });
  if (!inOrganization(ctx)) throw refusal();
  for (const id of ids) {
    const entity = await resolveEntity(ctx, { entityType, identifier: id, tenantId: ctx.var.tenantId });
    if (!entity || !(await editable(ctx, entity))) throw refusal();
  }
};

interface AuthorizeYjsEditorOpts {
  entityType: ProductEntityType;
  entityId: string;
}

/**
 * Checks that the caller may collaboratively edit one product entity, for the token, pull and push routes alike, and
 * returns its document's scope as the entity row states it: the relay and the log trust that scope, so none of it is
 * taken from the request. A foreign tenant is refused by tenantGuard; a missing or soft-deleted row, or one outside the
 * request's tenant and organization, reads as 404 (deleted, to a client); a row the caller may read but not update
 * answers 403 (view only), and so does a row its module's `yjsEditable` closes. Collaborative editing confers no
 * system-admin bypass, as the relay authorizes the socket: a system admin whose memberships do not grant update gets a
 * 403 and edits without the relay.
 */
export async function authorizeYjsEditor(ctx: OrgContext, { entityType, entityId }: AuthorizeYjsEditorOpts): Promise<YjsDocScope> {
  const { entity } = await getValidProduct(ctx, entityId, entityType, 'update');

  const access = accessFrom(ctx);
  const subject = buildSubjectFromEntity(entityType, entity);
  const editable = editableChecks.get(entityType);
  if ('visitor' in access || !checkAccess(withoutSystemAdmin(access), 'update', subject).allowed || (editable && !(await editable(ctx, entity)))) {
    throw new AppError(403, 'forbidden', 'warn', { entityType, meta: { action: 'update' } });
  }

  return { entityType, entityId: entity.id, tenantId: entity.tenantId, organizationId: entity.organizationId };
}
