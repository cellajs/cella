// review status:unreviewed

import type { z } from '@hono/zod-openapi';
import { and, count, eq, exists, inArray, isNull, ne, notExists, notInArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { hierarchy } from 'shared';
import type { ActorContext, DbContext, TenantDbContext, UserContext } from '#/core/context';
import { preconditionWhere } from '#/core/preconditions';
import { exactTotal, resolveListTotal } from '#/db/utils/list-total';
import { servedColumns } from '#/db/utils/served-columns';
import { updateStamps } from '#/db/utils/stamps';
import { writeTransaction } from '#/db/write-transaction';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { undeletedTenantWhere } from '#/modules/memberships/memberships-queries';
import { withOrganizationDefaults } from '#/modules/organization/helpers/select';
import { type InsertOrganizationModel, organizationsTable } from '#/modules/organization/organization-db';
import type { organizationListQuerySchema } from '#/modules/organization/organization-schema';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { readableChannelsWhere } from '#/permissions/readable-rows';
import { getIsoDate } from '#/utils/iso-date';
import type { PageWindow } from '#/utils/list-page';
import { getOrderColumns } from '#/utils/order-column';
import { searchFilter } from '#/utils/sql';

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

/** How many organizations a tenant holds: 0 or 1, since `organizations.tenant_id` is unique. */
export const countOrganizationsByTenant = async (ctx: DbContext, { tenantId }: { tenantId: string }) => {
  const [result] = await ctx.var.db.select({ count: count() }).from(organizationsTable).where(eq(organizationsTable.tenantId, tenantId));
  return result.count;
};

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

/** Inserts organization rows and returns them as stored. */
export const insertOrganizations = async (ctx: DbContext, { orgs }: { orgs: InsertOrganizationModel[] }) =>
  writeTransaction(ctx, (txCtx) => txCtx.var.db.insert(organizationsTable).values(orgs).returning());

/** Writes `values` in the request's tenant; undefined when no row matches the id and the request's preconditions. */
export const updateOrganization = async (ctx: ActorContext, { id, values }: { id: string; values: Partial<InsertOrganizationModel> }) => {
  const { db, tenantId } = ctx.var;
  const rows = await db
    .update(organizationsTable)
    .set(values)
    .where(and(eq(organizationsTable.id, id), eq(organizationsTable.tenantId, tenantId), preconditionWhere(ctx, organizationsTable)))
    .returning();
  return rows.at(0);
};

/** Undefined when the organization is no draft, another call published it first, or the preconditions fail. */
export const publishOrganization = async (ctx: UserContext & TenantDbContext, { id }: { id: string }) => {
  const { db, tenantId, user } = ctx.var;
  const at = getIsoDate();
  const rows = await db
    .update(organizationsTable)
    .set({ publishedAt: at, ...updateStamps(user.id, at) })
    .where(
      and(
        eq(organizationsTable.id, id),
        eq(organizationsTable.tenantId, tenantId),
        isNull(organizationsTable.publishedAt),
        preconditionWhere(ctx, organizationsTable),
      ),
    )
    .returning();
  return rows.at(0);
};

interface FindListedOrganizationsOpts extends Pick<z.infer<typeof organizationListQuerySchema>['orderBy'], 'sort' | 'order'> {
  /** Keeps the organizations this user holds a membership in. */
  memberUserId?: string;
  /** Keeps only these organizations. */
  organizationIds?: string[];
  /** The user whose menu order `displayOrder` sorts by. */
  menuUserId: string;
  q?: string;
}

/** A page of the live organizations the caller reads, in the list's order, and their total. */
export const findListedOrganizations = async (ctx: UserContext, opts: FindListedOrganizationsOpts, page: PageWindow) => {
  const { memberUserId, organizationIds, menuUserId, q, sort, order } = opts;
  const { db } = ctx.var;
  const entityType = 'organization';

  const membershipOf = (userId: string) =>
    and(eq(membershipsTable.channelType, entityType), eq(membershipsTable.channelId, organizationsTable.id), eq(membershipsTable.userId, userId));

  const where = and(
    readableChannelsWhere(ctx, organizationsTable),
    eq(organizationsTable.archived, false),
    undeletedTenantWhere(organizationsTable.tenantId),
    searchFilter([organizationsTable.name], q),
    organizationIds ? inArray(organizationsTable.id, organizationIds) : undefined,
    memberUserId ? exists(db.select({ id: membershipsTable.id }).from(membershipsTable).where(membershipOf(memberUserId))) : undefined,
  );

  const menuOrder = db.select({ displayOrder: membershipsTable.displayOrder }).from(membershipsTable).where(membershipOf(menuUserId));
  const orderBy = getOrderColumns({
    sort,
    order,
    columns: { id: organizationsTable.id, name: organizationsTable.name, createdAt: organizationsTable.createdAt, displayOrder: sql`(${menuOrder})` },
    tieBreaker: organizationsTable.id,
  });

  const itemsQuery = db
    .select(servedColumns(organizationsTable))
    .from(organizationsTable)
    .where(where)
    .orderBy(...orderBy)
    .limit(page.limit)
    .offset(page.offset);
  const { items, total } = await resolveListTotal(itemsQuery, exactTotal(db.select({ total: count() }).from(organizationsTable).where(where)));
  return { items: items.map(withOrganizationDefaults), total };
};
