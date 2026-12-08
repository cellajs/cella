import { and, eq, getColumns, type SQL, sql } from 'drizzle-orm';
import { appConfig, type ChannelEntityType, hierarchy, type ProductEntityType } from 'shared';
import type { ActorContext, TenantOrgIdsContext } from '#/core/context';
import { recordListRead } from '#/core/list-read-check';
import { bindingColumnOf } from '#/db/binding-columns';
import { publishedWhere } from '#/db/utils/draft-rows';
import { requestOrganization, requestOrganizationWhere } from '#/db/utils/request-organization';
import { type AccessContext, accessFrom } from '#/permissions/access';
import { getValidProduct } from '#/permissions/get-valid-product';
import { productRowsWhere, readableChannelsWhere, readGrantsOf, readsWholeChannel } from '#/permissions/read-grants';
import { type entityTables, getEntityTable } from '#/tables';

/** A product type's table. */
export type ProductTable = (typeof entityTables)[ProductEntityType];

/** A channel type's table. */
export type ChannelTable = (typeof entityTables)[ChannelEntityType];

/** The rows of a product table the caller may list, and what it reads beside them. */
interface ReadableProductRows {
  /** The request's tenant and organization, the caller's read grants, published rows only and no bound row. */
  where: SQL;
  /** The caller's own drafts among the rows the same grants read, which no list holds: none for a visitor or a table without drafts. */
  ownDrafts: SQL;
  /** Whether the caller reads every row of the organization. */
  wholeOrganization: boolean;
}

/** @throws Error for a table no product or channel type registers: a read builder reads entity tables alone. */
const entityTypeOf = (table: ProductTable | ChannelTable): ProductEntityType | ChannelEntityType => {
  const entityType = [...hierarchy.productTypes, ...hierarchy.channelTypes].find((type) => getEntityTable(type) === table);
  if (!entityType) throw new Error('[Permission] A read builder was given a table no product or channel type registers.');
  return entityType;
};

/**
 * The rows of an entity table the caller may list, as SQL: what the single-row read (`getValidProduct`,
 * `getValidChannel`) admits, for every row at once. The type is read off the table, so grants and table never disagree.
 * A product table reads inside the request's organization, without drafts and bound rows. A channel table reads inside
 * the request's tenant where the route has one, with the draft channels the caller reads; archived channels are among
 * them, which a list narrows away itself. Narrow the rows further with conditions of your own beside `where`.
 * @throws AppError 500 for a product table on a route without `tenantGuard` and `orgGuard`.
 */
export function readableRowsWhere(ctx: TenantOrgIdsContext & AccessContext, table: ProductTable): ReadableProductRows;
export function readableRowsWhere(ctx: TenantOrgIdsContext & AccessContext, table: ChannelTable): { where: SQL };
export function readableRowsWhere(
  ctx: TenantOrgIdsContext & AccessContext,
  table: ProductTable | ChannelTable,
): ReadableProductRows | { where: SQL } {
  const entityType = entityTypeOf(table);
  const access = accessFrom(ctx);
  recordListRead(entityType);

  if (hierarchy.isChannel(entityType)) {
    const { tenantId } = ctx.var;
    // A list across tenants has no tenant of its own; a route inside one reads only its rows, as `getValidChannel` does.
    const inTenant = tenantId ? eq(getColumns(table).tenantId, tenantId) : undefined;
    return { where: and(inTenant, readableChannelsWhere(access, table, entityType)) ?? sql`true` };
  }

  const { organizationId } = requestOrganization(ctx, entityType);
  // Cast: a table that is no channel type's is a product type's.
  const inRequest = requestOrganizationWhere(ctx, table as ProductTable, entityType);
  const grants = readGrantsOf(access, entityType, organizationId);
  const { listed, ownDrafts } = productRowsWhere(grants, table, entityType, access, organizationId);
  return {
    where: and(inRequest, listed) ?? inRequest,
    ownDrafts: and(inRequest, ownDrafts) ?? inRequest,
    wholeOrganization: readsWholeChannel(grants, { organization: organizationId }),
  };
}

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
  const inRequest = requestOrganizationWhere(ctx, table, boundType);
  return and(inRequest, eq(bindingColumn, host.id), publishedWhere(table)) ?? inRequest;
};
