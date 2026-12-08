import { and, eq, type SQL } from 'drizzle-orm';
import { appConfig, hierarchy, type ProductEntityType } from 'shared';
import type { ActorContext, ScopeContext } from '#/core/context';
import { bindingColumnOf } from '#/db/binding-columns';
import { publishedRowsPredicate } from '#/db/utils/published-predicate';
import { requestScope, requestScopeWhere } from '#/db/utils/request-scope';
import { type AccessContext, accessFrom } from '#/permissions/access';
import { resolveCollectionReadFilter } from '#/permissions/collection-scope';
import { getValidProduct } from '#/permissions/get-valid-product';
import { recordListRead } from '#/permissions/list-read-check';
import { buildCollectionReadWhere, buildOwnDraftsWhere } from '#/permissions/row-predicates';
import { type entityTables, getEntityTable } from '#/tables';

/** A product type's table. */
export type ProductTable = (typeof entityTables)[ProductEntityType];

/** @throws Error for a table no product type registers: a read builder reads product tables alone. */
const productTypeOf = (table: ProductTable): ProductEntityType => {
  const entityType = hierarchy.productTypes.find((type) => getEntityTable(type) === table);
  if (!entityType) throw new Error('[Permission] A read builder was given a table no product type registers.');
  return entityType;
};

/**
 * The rows of a product table the caller may list in the request's organization, as one predicate: the request's
 * tenant and organization, the caller's read scope, published rows only and no bound row. The type is read off the table,
 * so filter, table and organization never disagree. `orgWide` says the caller reads every row of the organization.
 * `ownDrafts` holds the caller's own drafts among the rows the same scope reads, which no list holds and the engine
 * reads beside it: none for a visitor or a table without drafts.
 * @param requested - Home-channel narrowing from the request (`resolveCollectionReadFilter`).
 * @throws AppError 500 on a route without `tenantGuard` and `orgGuard`; 404 for a requested channel outside the scope.
 */
export const readableRowsWhere = (
  ctx: ScopeContext & AccessContext,
  table: ProductTable,
  requested?: { homeChannelId?: string; homeChannelIds?: string[] },
): { where: SQL; ownDrafts: SQL; orgWide: boolean } => {
  const entityType = productTypeOf(table);
  const { organizationId } = requestScope(ctx, entityType);
  const scopeWhere = requestScopeWhere(ctx, table, entityType);
  const access = accessFrom(ctx);
  const filter = resolveCollectionReadFilter(access, entityType, organizationId, requested);
  recordListRead(entityType);
  return {
    where: and(scopeWhere, buildCollectionReadWhere(filter, table, access, organizationId)) ?? scopeWhere,
    ownDrafts: and(scopeWhere, buildOwnDraftsWhere(filter, table, access, organizationId)) ?? scopeWhere,
    orgWide: filter.orgWide,
  };
};

/**
 * The published rows of `boundType` bound to one host row, which the caller reads: a bound row reads where its host reads.
 * @throws Error when no product binding names `boundType`.
 * @throws AppError 404 when the caller may not read the host (`getValidProduct`).
 * @public
 */
export const boundRowsWhere = async (ctx: ActorContext, boundType: ProductEntityType, hostId: string): Promise<SQL> => {
  const binding = appConfig.productBindings.find(({ boundProductType }) => boundProductType === boundType);
  const table = getEntityTable(boundType);
  const bindingColumn = bindingColumnOf(table);
  if (!binding || !bindingColumn) throw new Error(`[Permission] boundRowsWhere: no product binding names "${boundType}".`);

  const { entity: host } = await getValidProduct(ctx, hostId, binding.hostProductType, 'read');
  recordListRead(boundType);
  const scopeWhere = requestScopeWhere(ctx, table, boundType);
  return and(scopeWhere, eq(bindingColumn, host.id), publishedRowsPredicate(table)) ?? scopeWhere;
};
