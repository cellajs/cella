import type { z } from '@hono/zod-openapi';
import { and, count, eq, exists, inArray, isNull, ne, notExists, notInArray, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { hierarchy, type TenantKind } from 'shared';
import type { ActorContext, DbContext, UserContext } from '#/core/context';
import { preconditionWhere } from '#/core/preconditions';
import { exactTotal, resolveListTotal } from '#/db/utils/list-total';
import { servedColumns } from '#/db/utils/served-columns';
import { updateStamps } from '#/db/utils/stamps';
import { writeTransaction } from '#/db/write-transaction';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { inUndeletedTenant } from '#/modules/memberships/memberships-queries';
import { withOrganizationDefaults } from '#/modules/organization/helpers/select';
import { type InsertOrganizationModel, organizationsTable } from '#/modules/organization/organization-db';
import type { organizationListQuerySchema } from '#/modules/organization/organization-schema';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { tenantOfKind } from '#/modules/tenants/tenants-queries';
import { hasProvenEmail } from '#/modules/user/helpers/select';
import { readableChannelsWhere } from '#/permissions/readable-rows';
import { getIsoDate } from '#/utils/iso-date';
import type { PageWindow } from '#/utils/list-page';
import { getOrderColumns } from '#/utils/order-column';
import { searchFilter } from '#/utils/sql';

/** The organization a tenant holds (organizations.tenant_id is unique); undefined before it is created. */
export const findOrganizationByTenant = async (ctx: DbContext, { tenantId }: { tenantId: string }) => {
  const [organization] = await ctx.var.db.select().from(organizationsTable).where(eq(organizationsTable.tenantId, tenantId)).limit(1);
  return organization;
};

/** How many organizations a tenant holds: 0 or 1, as `organizations.tenant_id` is unique. */
export const countOrganizationsByTenant = async (ctx: DbContext, { tenantId }: { tenantId: string }) => {
  const [result] = await ctx.var.db.select({ count: count() }).from(organizationsTable).where(eq(organizationsTable.tenantId, tenantId));
  return result.count;
};

/**
 * The organizations, in tenants not deleted yet, that deleting the accounts of `userIds` would leave without an admin
 * and with no one to make one: every admin is among them, and no other member has a proven address. Sample and
 * anonymous accounts have none.
 */
export const findOrganizationsHeldOnlyBy = async (ctx: DbContext, { userIds }: { userIds: string[] }) => {
  if (userIds.length === 0) return [];
  const adminRole = hierarchy.getMostPrivilegedRole('organization');
  const others = alias(membershipsTable, 'others');

  return ctx.var.db
    .selectDistinct({ id: organizationsTable.id, tenantId: organizationsTable.tenantId })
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
                notInArray(others.userId, userIds),
                or(eq(others.role, adminRole), hasProvenEmail(others.userId)),
              ),
            ),
        ),
      ),
    );
};

/** Inserts organization rows and returns them as stored. */
export const insertOrganizations = async (ctx: DbContext, { orgs }: { orgs: InsertOrganizationModel[] }) =>
  writeTransaction(ctx, (txCtx) => txCtx.var.db.insert(organizationsTable).values(orgs).returning());

/**
 * Writes `values` to the organization within the request's tenant. Undefined when no row matched, as when a write
 * moved the row past the request's preconditions (`preconditionWhere`).
 */
export const updateOrganization = async (ctx: ActorContext, { id, values }: { id: string; values: Partial<InsertOrganizationModel> }) => {
  const { db, tenantId } = ctx.var;
  const [updated] = await db
    .update(organizationsTable)
    .set(values)
    .where(and(eq(organizationsTable.id, id), eq(organizationsTable.tenantId, tenantId), preconditionWhere(ctx, organizationsTable)))
    .returning();
  return updated;
};

/**
 * Stamps a draft organization published. Undefined when it was not a draft, when another call published it first, or
 * when a write moved it past the request's preconditions.
 */
export const publishOrganization = async (ctx: UserContext, { id }: { id: string }) => {
  const { db, tenantId, user } = ctx.var;
  const at = getIsoDate();
  const [published] = await db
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
  return published;
};

interface FindListedOrganizationsOpts extends Pick<z.infer<typeof organizationListQuerySchema>['orderBy'], 'sort' | 'order'> {
  /** A system admin's list across tenants: deleted tenants' organizations included. */
  acrossTenants: boolean;
  /** Keeps the organizations this user holds a membership in. */
  memberUserId?: string;
  /** Keeps these organizations alone. */
  organizationIds?: string[];
  /** The user whose menu order `displayOrder` sorts by. */
  menuUserId: string;
  q?: string;
  /** Keeps the organizations of tenants of these kinds; unset keeps every kind. */
  tenantKinds?: TenantKind[];
}

/**
 * A page of the live organizations the caller reads (`readableChannelsWhere`), in the list's order, and their total. A
 * deleted tenant's organization is listed only `acrossTenants`.
 */
export const findListedOrganizations = async (ctx: UserContext, opts: FindListedOrganizationsOpts, page: PageWindow) => {
  const { acrossTenants, memberUserId, organizationIds, menuUserId, q, sort, order, tenantKinds } = opts;
  const { db } = ctx.var;
  const entityType = 'organization';

  const membershipOf = (userId: string) =>
    and(eq(membershipsTable.channelType, entityType), eq(membershipsTable.channelId, organizationsTable.id), eq(membershipsTable.userId, userId));

  const where = and(
    readableChannelsWhere(ctx, organizationsTable),
    eq(organizationsTable.archived, false),
    acrossTenants ? undefined : inUndeletedTenant(organizationsTable.tenantId),
    searchFilter([organizationsTable.name], q),
    organizationIds ? inArray(organizationsTable.id, organizationIds) : undefined,
    memberUserId ? exists(db.select({ id: membershipsTable.id }).from(membershipsTable).where(membershipOf(memberUserId))) : undefined,
    tenantKinds ? tenantOfKind(organizationsTable.tenantId, tenantKinds) : undefined,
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
