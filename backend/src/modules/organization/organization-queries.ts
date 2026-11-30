import type { z } from '@hono/zod-openapi';
import { and, count, eq, inArray, isNull, ne, notExists, notInArray, or, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { type EntityRole, hierarchy, type TenantKind } from 'shared';
import type { ActorContext, DbContext, UserContext } from '#/core/context';
import { preconditionWhere } from '#/core/preconditions';
import { exactTotal, resolveListTotal } from '#/db/utils/list-total';
import { servedColumns } from '#/db/utils/served-columns';
import { updateStamps } from '#/db/utils/stamps';
import { writeTransaction } from '#/db/write-transaction';
import { channelCountersTable } from '#/modules/entities/channel-counters-db';
import { getChannelCountsSelect } from '#/modules/entities/entities-queries';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { organizationFlagsSelect, setupConfigSelect } from '#/modules/organization/helpers/select';
import { type InsertOrganizationModel, organizationsTable } from '#/modules/organization/organization-db';
import type { organizationListQuerySchema } from '#/modules/organization/organization-schema';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { tenantOfKind } from '#/modules/tenants/tenants-queries';
import { hasProvenEmail } from '#/modules/user/helpers/select';
import { getIsoDate } from '#/utils/iso-date';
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

interface FindOrganizationsPaginatedOpts extends Pick<z.infer<typeof organizationListQuerySchema>['orderBy'], 'sort' | 'order'> {
  isSystemAdmin: boolean;
  targetUserId: string;
  /** Limits the list, its total and its includes to these organizations; unset lists every one the target belongs to. */
  organizationIds?: string[];
  q?: string;
  offset: number;
  limit: number;
  excludeHidden?: boolean;
  role?: EntityRole;
  /** Limits the list to organizations of tenants of these kinds; unset lists every kind. */
  tenantKinds?: TenantKind[];
  includeCounts: boolean;
}

/**
 * A page of organizations with its total: with `isSystemAdmin` every organization, deleted tenants included; otherwise
 * the ones `targetUserId` is a member of, without deleted tenants.
 */
export const findOrganizationsPaginated = async (ctx: DbContext, opts: FindOrganizationsPaginatedOpts) => {
  const { db } = ctx.var;
  const { isSystemAdmin, targetUserId, organizationIds, q, sort, order, offset, limit, excludeHidden, role, tenantKinds, includeCounts } = opts;

  const entityType = 'organization';

  const membershipKeyOn = and(
    eq(membershipsTable.organizationId, organizationsTable.id),
    eq(membershipsTable.userId, targetUserId),
    eq(membershipsTable.channelType, entityType),
  );

  // Membership filters (role/hidden) in JOIN ON so they only control whether the membership row is present.
  const membershipFilterOn = and(...(excludeHidden ? [eq(membershipsTable.hidden, false)] : []), ...(role ? [eq(membershipsTable.role, role)] : []));

  const membershipOn = and(membershipKeyOn, membershipFilterOn);

  const search = searchFilter([organizationsTable.name], q);
  // Org-only filters belong in WHERE (safe for both admin + non-admin); a deleted tenant's organization lists for system admins only.
  const orgWhere: SQL[] = [
    ...(isSystemAdmin
      ? []
      : [
          sql`NOT EXISTS (SELECT 1 FROM ${tenantsTable} WHERE ${tenantsTable.id} = ${organizationsTable.tenantId} AND ${tenantsTable.status} = 'deleted')`,
        ]),
    ...(search ? [search] : []),
    ...(organizationIds ? [inArray(organizationsTable.id, organizationIds)] : []),
    ...(tenantKinds ? [tenantOfKind(organizationsTable.tenantId, tenantKinds)] : []),
  ];

  const orderBy = getOrderColumns({
    sort,
    order,
    columns: {
      id: organizationsTable.id,
      name: organizationsTable.name,
      createdAt: organizationsTable.createdAt,
      displayOrder: membershipsTable.displayOrder,
    },
    tieBreaker: organizationsTable.id,
  });

  const countData = includeCounts ? getChannelCountsSelect(entityType) : null;
  const selectShape = {
    ...servedColumns(organizationsTable),
    organizationFlags: organizationFlagsSelect,
    setupConfig: setupConfigSelect,
    ...(countData && { counts: countData.countsSelect }),
  } as const;

  let query = isSystemAdmin
    ? db.select(selectShape).from(organizationsTable).leftJoin(membershipsTable, membershipOn).$dynamic()
    : db.select(selectShape).from(organizationsTable).innerJoin(membershipsTable, membershipOn).$dynamic();

  if (countData) {
    query = query.leftJoin(channelCountersTable, sql`${organizationsTable.id}::text = ${channelCountersTable.channelKey}`) as typeof query;
  }

  const itemsQuery = query
    .where(and(...orgWhere))
    .orderBy(...orderBy)
    .limit(limit)
    .offset(offset);

  const totalQuery = isSystemAdmin
    ? db
        .select({ total: count() })
        .from(organizationsTable)
        .where(and(...orgWhere))
    : db.select({ total: count() }).from(
        db
          .select({ id: organizationsTable.id })
          .from(organizationsTable)
          .innerJoin(membershipsTable, membershipOn)
          .where(and(...orgWhere))
          .as('organizations'),
      );

  return resolveListTotal(itemsQuery, exactTotal(totalQuery));
};
