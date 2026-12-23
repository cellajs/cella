// review:unreviewed

import { and, eq, inArray, ne, notExists, notInArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { hierarchy } from 'shared';
import type { DbContext, UserContext } from '#/core/context';
import { resolveListTotal } from '#/db/utils/list-total';
import { servedColumns } from '#/db/utils/served-columns';
import { loadCachedOrganization } from '#/middlewares/guard/org-cache';
import { type ChannelListFilters, channelListQuery } from '#/modules/entities/channel-list-queries';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { type InsertOrganizationModel, organizationsTable } from '#/modules/organization/organization-db';
import type { organizationListQuerySchema } from '#/modules/organization/organization-schema';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import type { OrderBy } from '#/schemas/common-schemas';
import type { PageSlice } from '#/utils/list-page';
import { getOrderColumns } from '#/utils/order-column';

/** The organization a tenant holds (organizations.tenant_id is unique); undefined before it is created. */
export const findOrganizationByTenant = async (ctx: DbContext, { tenantId }: { tenantId: string }) => {
  const rows = await ctx.var.db.select().from(organizationsTable).where(eq(organizationsTable.tenantId, tenantId)).limit(1);
  return rows.at(0);
};

/** An organization by id in whichever tenant holds it, for a system route; undefined when none does. */
export const findOrganizationById = async (ctx: DbContext, { id }: { id: string }) => {
  const rows = await ctx.var.db.select().from(organizationsTable).where(eq(organizationsTable.id, id)).limit(1);
  return rows.at(0);
};

/**
 * The tenant's organization by id, from the guard's cache or the database; undefined when the tenant holds none by that id.
 * The id reaches the query as sent: one that is no uuid answers 400, as on every other path.
 * @param organizationId - Lowercase, like the stored id.
 */
export const loadOrganization = (ctx: DbContext, { tenantId, organizationId }: { tenantId: string; organizationId: string }) =>
  loadCachedOrganization(tenantId, organizationId, async () => {
    const rows = await ctx.var.db
      .select()
      .from(organizationsTable)
      .where(and(eq(organizationsTable.id, organizationId), eq(organizationsTable.tenantId, tenantId)));
    return rows.at(0);
  });

/**
 * The organizations whose every admin is among `userIds`, one row per such admin: deleting those users would leave
 * each without an admin. A deleted tenant's organization is left out: the last-admin constraint exempts it too.
 */
export const findOrganizationsLeftWithoutAdmin = async (ctx: DbContext, { userIds }: { userIds: string[] }) => {
  if (userIds.length === 0) return [];
  const adminRole = hierarchy.getMostPrivilegedRole('organization');
  const others = alias(membershipsTable, 'others');

  return ctx.var.db
    .select({ id: organizationsTable.id, name: organizationsTable.name, userId: membershipsTable.userId })
    .from(organizationsTable)
    .innerJoin(tenantsTable, eq(tenantsTable.id, organizationsTable.tenantId))
    .innerJoin(
      membershipsTable,
      and(
        eq(membershipsTable.channelType, 'organization'),
        eq(membershipsTable.channelId, organizationsTable.id),
        eq(membershipsTable.role, adminRole),
        inArray(membershipsTable.userId, userIds),
      ),
    )
    .where(
      and(
        ne(tenantsTable.status, 'deleted'),
        notExists(
          ctx.var.db
            .select({ id: others.id })
            .from(others)
            .where(
              and(
                eq(others.channelType, 'organization'),
                eq(others.channelId, organizationsTable.id),
                eq(others.role, adminRole),
                notInArray(others.userId, userIds),
              ),
            ),
        ),
      ),
    );
};

/** Inserts the tenant's organization and returns it as stored. */
export const insertOrganization = async (ctx: DbContext, organization: InsertOrganizationModel) => {
  const [inserted] = await ctx.var.db.insert(organizationsTable).values(organization).returning();
  return inserted;
};

type ListedOrganizationsOpts = ChannelListFilters & OrderBy<typeof organizationListQuerySchema> & { slug?: string };

/** A page of the existing organizations the caller reads among `filters` and an exact `slug`, in the list's order, and their total. */
export const findListedOrganizations = async (ctx: UserContext, { field, direction, slug, ...filters }: ListedOrganizationsOpts, page: PageSlice) => {
  const narrowedBy = [slug ? eq(organizationsTable.slug, slug) : undefined];
  const { where, sortColumns, total } = channelListQuery(ctx, 'organization', { ...filters, narrowedBy });
  const itemsQuery = ctx.var.db
    .select(servedColumns(organizationsTable))
    .from(organizationsTable)
    .where(where)
    .orderBy(...getOrderColumns({ field, direction, columns: sortColumns, tieBreaker: organizationsTable.id }))
    .limit(page.limit)
    .offset(page.offset);
  return resolveListTotal(itemsQuery, total, page);
};
