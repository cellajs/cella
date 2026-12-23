// review:unreviewed

import { and, eq, isNull, type SQL, sql } from 'drizzle-orm';
import { type ChannelEntityType, channelReadGrants, hierarchy, type ProductEntityType, readGrants } from 'shared';
import type { TenantOrgIdsContext } from '#/core/context';
import { recordReadableRows } from '#/core/list-read-check';
import { requestOrganization, requestOrganizationWhere } from '#/db/utils/request-organization';
import { organizationColumnOf } from '#/modules/entities/entities-queries';
import { type AccessContext, accessFrom } from '#/permissions/access';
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

/** The rows of a product table the caller's read grants reach, inside the request's organization. */
const grantedProductsWhere = (ctx: ReadContext, table: ProductEntityTable): SQL => {
  const productType = typeOfTable(hierarchy.productTypes, table);
  recordReadableRows(productType);
  const grants = readGrants(accessFrom(ctx), productType, requestOrganization(ctx, productType).organizationId);
  return and(requestOrganizationWhere(ctx, table, productType), grantsWhere(grants, table, productType, ctx.var.actor?.id)) ?? sql`false`;
};

interface ListedProductsOpts {
  /** Keeps soft-deleted rows: a range fetch returns them as tombstones. */
  includeTombstones?: boolean;
}

/**
 * The published product rows `getValidProduct` admits, inside the request's organization.
 * Narrow them with conditions joined by `and`. The tenant policy hides no soft-deleted row: this filter does, unless `includeTombstones`.
 * @throws AppError 500 on a route without `tenantGuard`.
 */
export const listedProductsWhere = (ctx: ReadContext, table: ProductEntityTable, { includeTombstones = false }: ListedProductsOpts = {}): SQL => {
  const listed = listedWhere(grantedProductsWhere(ctx, table), table);
  return includeTombstones ? listed : (and(listed, isNull(table.deletedAt)) ?? listed);
};

/**
 * The caller's own drafts of a product table within their read grants, none for a visitor or a table without drafts.
 * A read of the rows `getValidProduct` admits joins this and `listedProductsWhere` with `or`.
 * @throws AppError 500 on a route without `tenantGuard`.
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
  const { organizationId } = ctx.var;
  // A route in an organization reads only its rows, like `getValidChannel`; a list across organizations has none.
  const inOrganization = organizationId ? eq(organizationColumnOf(channelType), organizationId) : undefined;
  const granted = channelGrantsWhere(channelReadGrants(accessFrom(ctx), channelType), table, channelType, ctx.var.actor?.id);
  return and(inOrganization, granted) ?? granted;
};
