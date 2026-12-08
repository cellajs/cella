import { and, eq, type SQL, sql } from 'drizzle-orm';
import { appConfig, type ChannelEntityType, channelReadGrants, hierarchy, type ProductEntityType, readGrants, scopeAllows } from 'shared';
import type { ActorContext, TenantOrgIdsContext } from '#/core/context';
import { recordListRead } from '#/core/list-read-check';
import { hostColumnOf } from '#/db/host-columns';
import { publishedWhere } from '#/db/utils/draft-rows';
import { requestOrganization, requestOrganizationWhere } from '#/db/utils/request-organization';
import { type AccessContext, accessFrom } from '#/permissions/access';
import { getValidProduct } from '#/permissions/get-valid-product';
import { channelGrantsWhere, grantsWhere, listedWhere, ownDraftsAmong } from '#/permissions/read-grants';
import { type entityTables, getEntityTable } from '#/tables';

/** A product type's table. */
export type ProductTable = (typeof entityTables)[ProductEntityType];

/** A channel type's table. */
export type ChannelTable = (typeof entityTables)[ChannelEntityType];

type ReadContext = TenantOrgIdsContext & AccessContext;

/**
 * The entity type a table registers under: the type is read off the table, and so grants and table never disagree.
 * @throws Error for a table none of `types` registers: a read builder reads entity tables alone.
 */
const typeOfTable = <T extends ProductEntityType | ChannelEntityType>(types: readonly T[], table: ProductTable | ChannelTable): T => {
  const entityType = types.find((type) => getEntityTable(type) === table);
  if (!entityType) throw new Error('[Permission] A read builder was given a table no product or channel type registers.');
  return entityType;
};

/** The rows of a product table inside the request's tenant and organization that the caller's read grants reach. */
const grantedProductsWhere = (ctx: ReadContext, table: ProductTable): SQL => {
  const productType = typeOfTable(hierarchy.productTypes, table);
  recordListRead(productType);
  const grants = readGrants(accessFrom(ctx), productType, requestOrganization(ctx, productType).organizationId);
  return and(requestOrganizationWhere(ctx, table, productType), grantsWhere(grants, table, productType, ctx.var.actor?.id)) ?? sql`false`;
};

/**
 * The rows of a product table a list, a count, a search or a sync holds, as SQL: the published rows the single-row
 * read (`getValidProduct`) admits, inside the request's tenant and organization, without bound rows. Narrow them with
 * conditions of your own, joined with `and`.
 * @throws AppError 500 on a route without `tenantGuard` and `orgGuard`.
 */
export const listedProductsWhere = (ctx: ReadContext, table: ProductTable): SQL => listedWhere(grantedProductsWhere(ctx, table), table);

/**
 * The caller's own drafts of a product table, as SQL: among the rows the same grants reach, and in no list. No row for
 * a visitor or a table without drafts. A read of the rows the single-row read admits joins both with `or`.
 * @throws AppError 500 on a route without `tenantGuard` and `orgGuard`.
 */
export const ownDraftsWhere = (ctx: ReadContext, table: ProductTable): SQL =>
  ownDraftsAmong(grantedProductsWhere(ctx, table), table, ctx.var.actor?.id);

/**
 * The rows of a channel table the caller may list, as SQL: what the single-row read (`getValidChannel`) admits, for
 * every row at once, inside the request's tenant where the route has one. A draft channel is among them for the holder
 * of a role on it and for whoever may update it; archived channels are among them, which a list narrows away itself.
 */
export const readableChannelsWhere = (ctx: ReadContext, table: ChannelTable): SQL => {
  const channelType = typeOfTable(hierarchy.channelTypes, table);
  recordListRead(channelType);
  const { tenantId } = ctx.var;
  // A list across tenants has no tenant of its own; a route inside one reads only its rows, as `getValidChannel` does.
  const inTenant = tenantId ? eq(table.tenantId, tenantId) : undefined;
  return and(inTenant, channelGrantsWhere(channelReadGrants(accessFrom(ctx), channelType), table, channelType, ctx.var.actor?.id)) ?? sql`true`;
};

/**
 * The published rows of `boundType` bound to one host row, which the caller reads: a bound row reads where its host
 * reads. No row for an API key or access token whose access scopes leave out the bound type's read.
 * @throws Error when no product binding names `boundType`.
 * @throws AppError 404 when the caller may not read the host (`getValidProduct`).
 * @public
 */
export const boundRowsWhere = async (ctx: ActorContext, boundType: ProductEntityType, hostId: string): Promise<SQL> => {
  const binding = appConfig.productBindings.find(({ boundProductType }) => boundProductType === boundType);
  const table = getEntityTable(boundType);
  const hostColumn = hostColumnOf(table);
  if (!binding || !hostColumn) throw new Error(`[Permission] boundRowsWhere: no product binding names "${boundType}".`);

  const { entity: host } = await getValidProduct(ctx, hostId, binding.hostProductType, 'read');
  recordListRead(boundType);
  if (!scopeAllows(accessFrom(ctx), boundType, 'read')) return sql`false`;
  const inRequest = requestOrganizationWhere(ctx, table, boundType);
  return and(inRequest, eq(hostColumn, host.id), publishedWhere(table)) ?? inRequest;
};
