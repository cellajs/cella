// review:unreviewed

import { and, eq, type SQL, sql } from 'drizzle-orm';
import { appConfig, type ChannelEntityType, channelReadGrants, hierarchy, type ProductEntityType, readGrants, scopeAllows } from 'shared';
import type { ActorContext, TenantOrgIdsContext } from '#/core/context';
import { recordReadableRows } from '#/core/list-read-check';
import { boundHostColumnOf } from '#/db/bound-host-columns';
import { publishedWhere } from '#/db/utils/draft-rows';
import { requestOrganization, requestOrganizationWhere } from '#/db/utils/request-organization';
import { type AccessContext, accessFrom } from '#/permissions/access';
import { getValidProduct } from '#/permissions/get-valid-product';
import { channelGrantsWhere, grantsWhere, listedWhere, ownDraftsAmongWhere } from '#/permissions/read-grants';
import { type entityTables, getEntityTable } from '#/tables';

/** A product type's table. */
export type ProductEntityTable = (typeof entityTables)[ProductEntityType];

/** A channel type's table. */
export type ChannelEntityTable = (typeof entityTables)[ChannelEntityType];

type ReadContext = TenantOrgIdsContext & AccessContext;

/**
 * The entity type a table registers under, read off the table: grants and table never disagree.
 * @throws Error for a table none of `types` registers: a readable-rows filter reads entity tables alone.
 */
const typeOfTable = <T extends ProductEntityType | ChannelEntityType>(types: readonly T[], table: ProductEntityTable | ChannelEntityTable): T => {
  const entityType = types.find((type) => getEntityTable(type) === table);
  if (!entityType) throw new Error('[Permission] A readable-rows filter was given a table no product or channel type registers.');
  return entityType;
};

/** The rows of a product table the caller's read grants reach, inside the request's tenant and organization. */
const grantedProductsWhere = (ctx: ReadContext, table: ProductEntityTable): SQL => {
  const productType = typeOfTable(hierarchy.productTypes, table);
  recordReadableRows(productType);
  const grants = readGrants(accessFrom(ctx), productType, requestOrganization(ctx, productType).organizationId);
  return and(requestOrganizationWhere(ctx, table, productType), grantsWhere(grants, table, productType, ctx.var.actor?.id)) ?? sql`false`;
};

/**
 * The published, unbound product rows `getValidProduct` admits, inside the request's tenant and organization.
 * Narrow them with conditions joined by `and`.
 * @throws AppError 500 on a route without `tenantGuard` and `orgGuard`.
 */
export const listedProductsWhere = (ctx: ReadContext, table: ProductEntityTable): SQL => listedWhere(grantedProductsWhere(ctx, table), table);

/**
 * The caller's own drafts of a product table within their read grants, none for a visitor or a table without drafts.
 * A read of the rows `getValidProduct` admits joins this and `listedProductsWhere` with `or`.
 * @throws AppError 500 on a route without `tenantGuard` and `orgGuard`.
 */
export const ownDraftsWhere = (ctx: ReadContext, table: ProductEntityTable): SQL =>
  ownDraftsAmongWhere(grantedProductsWhere(ctx, table), table, ctx.var.actor?.id);

/**
 * The rows of a channel table `getValidChannel` admits; a list filters out the archived ones itself.
 * A draft channel is among them for a role holder on it and for whoever may update it.
 */
export const readableChannelsWhere = (ctx: ReadContext, table: ChannelEntityTable): SQL => {
  const channelType = typeOfTable(hierarchy.channelTypes, table);
  recordReadableRows(channelType);
  const { tenantId } = ctx.var;
  // A route in a tenant reads only that tenant's rows, like `getValidChannel`; a list across tenants has no tenant.
  const inTenant = tenantId ? eq(table.tenantId, tenantId) : undefined;
  const granted = channelGrantsWhere(channelReadGrants(accessFrom(ctx), channelType), table, channelType, ctx.var.actor?.id);
  return and(inTenant, granted) ?? granted;
};

/**
 * The published rows of `boundType` bound to one host row: a bound row is readable where its host is.
 * No row for an API key or access token whose access scopes leave out the read of `boundType`.
 * @throws Error when no product binding names `boundType`.
 * @throws AppError 404 when the caller may not read the host (`getValidProduct`).
 * @public
 */
export const boundRowsWhere = async (ctx: ActorContext, boundType: ProductEntityType, hostId: string): Promise<SQL> => {
  const binding = appConfig.productBindings.find(({ boundProductType }) => boundProductType === boundType);
  const table = getEntityTable(boundType);
  const boundHostColumn = boundHostColumnOf(table);
  if (!binding || !boundHostColumn) throw new Error(`[Permission] boundRowsWhere: no product binding names "${boundType}".`);

  const { entity: host } = await getValidProduct(ctx, hostId, binding.hostProductType, 'read');
  recordReadableRows(boundType);
  if (!scopeAllows(accessFrom(ctx), boundType, 'read')) return sql`false`;
  const inRequest = requestOrganizationWhere(ctx, table, boundType);
  return and(inRequest, eq(boundHostColumn, host.id), publishedWhere(table)) ?? inRequest;
};
