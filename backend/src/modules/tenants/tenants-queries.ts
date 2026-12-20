// review:unreviewed

import { and, count, eq, gte, inArray, lt, notInArray, or, type SQL, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { TenantKind } from 'shared';
import type { DbContext } from '#/core/context';
import type { ActorId } from '#/db/utils/ids';
import { exactTotal, resolveListTotal } from '#/db/utils/list-total';
import { updateStamps } from '#/db/utils/stamps';
import { writeTransaction } from '#/db/write-transaction';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { organizationsTable } from '#/modules/organization/organization-db';
import { normalizeRestrictions } from '#/modules/tenants/tenant-restrictions';
import { tenantServesWhere } from '#/modules/tenants/tenant-serving';
import { type InsertTenantModel, type TenantModel, tenantsTable } from '#/modules/tenants/tenants-db';
import type { tenantListQuerySchema } from '#/modules/tenants/tenants-schema';
import type { OrderBy } from '#/schemas/common-schemas';
import { minimalBaseColumns, toMinimalBase } from '#/schemas/minimal-base';
import { getIsoDate } from '#/utils/iso-date';
import { getOrderColumns } from '#/utils/order-column';
import { pick } from '#/utils/pick';
import { searchFilter } from '#/utils/sql';

/** Tenant columns a response carries. */
const tenantColumns = pick(tenantsTable, [
  'id',
  'kind',
  'status',
  'statusChangedAt',
  'expiresAt',
  'restrictions',
  'authMethods',
  'createdBy',
  'createdAt',
  'updatedAt',
  'updatedBy',
]);

const tenantOrderColumns = { organization: organizationsTable.name, createdAt: tenantsTable.createdAt };

/** Tenant rows joined with the organization each holds (organizations.tenant_id is unique). */
const selectTenants = (ctx: DbContext) =>
  ctx.var.db
    .select({
      ...tenantColumns,
      organization: minimalBaseColumns(organizationsTable),
    })
    .from(tenantsTable)
    .leftJoin(organizationsTable, eq(organizationsTable.tenantId, tenantsTable.id))
    .$dynamic();

type TenantRow = Awaited<ReturnType<typeof selectTenants>>[number];

/** Fills the restriction fields an older row lacks: one such row must not fail a whole list. */
const toTenant = ({ organization, ...tenant }: TenantRow) => ({
  ...tenant,
  restrictions: normalizeRestrictions(tenant.restrictions),
  organization: organization && toMinimalBase('organization', organization),
});

/** Admits a row whose tenant (the `tenantId` column) is of one of `kinds`; an empty `kinds` admits no row. */
export const tenantKindWhere = (tenantId: AnyPgColumn, kinds: TenantKind[]): SQL =>
  kinds.length === 0
    ? sql`false`
    : sql`EXISTS (SELECT 1 FROM ${tenantsTable} WHERE ${tenantsTable.id} = ${tenantId} AND ${inArray(tenantsTable.kind, kinds)})`;

interface FindTenantsPageOpts extends OrderBy<typeof tenantListQuerySchema> {
  /** Searches the organization's name and the tenant id. */
  q?: string;
  status?: TenantModel['status'];
  kinds: TenantKind[];
  limit: number;
  offset: number;
}

/** A page of tenants of `kinds`, each with its organization, and the total. */
export const findTenantsPage = async (ctx: DbContext, { q, status, kinds, field, direction, limit, offset }: FindTenantsPageOpts) => {
  const filter = and(
    searchFilter([organizationsTable.name, tenantsTable.id], q),
    status ? eq(tenantsTable.status, status) : undefined,
    inArray(tenantsTable.kind, kinds),
  );

  const orderBy = getOrderColumns({ field, direction, columns: tenantOrderColumns, tieBreaker: tenantsTable.id });

  const itemsQuery = selectTenants(ctx)
    .where(filter)
    .orderBy(...orderBy)
    .limit(limit)
    .offset(offset)
    .then((rows) => rows.map(toTenant));

  const totalQuery = ctx.var.db
    .select({ total: count() })
    .from(tenantsTable)
    .leftJoin(organizationsTable, eq(organizationsTable.tenantId, tenantsTable.id))
    .where(filter);
  return resolveListTotal(itemsQuery, exactTotal(totalQuery), { limit, offset });
};

interface FindTenantOpts {
  where: SQL | undefined;
  /** Locks the tenant row until the enclosing transaction ends; needs a read-write transaction. */
  forUpdate?: boolean;
}

/** The first tenant matching `where`, in its response shape; undefined when none matches. */
export const findTenant = async (ctx: DbContext, { where, forUpdate = false }: FindTenantOpts) => {
  const query = selectTenants(ctx).where(where).limit(1);
  // The organization joins from the nullable side, so the lock names the tenant row alone.
  const [row] = forUpdate ? await query.for('no key update', { of: tenantsTable }) : await query;
  return row ? toTenant(row) : undefined;
};

/** The restrictions patch the tenant's row stores, without the config defaults; `{}` for an unknown id. */
export const findStoredRestrictions = async (ctx: DbContext, { id }: { id: string }) => {
  const [row] = await ctx.var.db.select({ restrictions: tenantsTable.restrictions }).from(tenantsTable).where(eq(tenantsTable.id, id));
  return row?.restrictions ?? {};
};

interface TenantCreatorOpts {
  createdBy: string;
}

/** A tenant the user created that holds no organization yet, in its response shape; undefined when none does. */
export const findOrphanTenant = async (ctx: DbContext, { createdBy }: TenantCreatorOpts) => {
  const tenantsWithOrg = ctx.var.db.select({ tenantId: organizationsTable.tenantId }).from(organizationsTable);
  return findTenant(ctx, { where: and(eq(tenantsTable.createdBy, createdBy), notInArray(tenantsTable.id, tenantsWithOrg)) });
};

/** The demo tenant the user is a member of, also one they did not create: an app may seat guests in a demo. */
export const findDemoTenant = async (ctx: DbContext, { userId }: { userId: string }) => {
  const memberOf = ctx.var.db.select({ tenantId: membershipsTable.tenantId }).from(membershipsTable).where(eq(membershipsTable.userId, userId));
  // A demo past its end or deleted is over before the sweep removes it
  return findTenant(ctx, { where: and(inArray(tenantsTable.id, memberOf), eq(tenantsTable.kind, 'demo'), tenantServesWhere()) });
};

/** Serializes demo creations until the transaction ends: a burst at the day's cap is counted one at a time. */
export const lockDemoCreation = async (ctx: DbContext) => {
  await ctx.var.db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('demo_creation', 0))`);
};

/**
 * Serializes one user's creations until the transaction ends: a burst reads the orphan and the count one at a time.
 * Runs as its own statement: the reads after it take their snapshot once the lock is granted.
 */
export const lockTenantCreation = async (ctx: DbContext, { createdBy }: TenantCreatorOpts) => {
  await ctx.var.db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`tenant_creation:${createdBy}`}, 0))`);
};

/** How many tenants the user created, deleted ones included. */
export const countTenantsCreatedBy = async (ctx: DbContext, { createdBy }: TenantCreatorOpts) => {
  const [{ total }] = await ctx.var.db.select({ total: count() }).from(tenantsTable).where(eq(tenantsTable.createdBy, createdBy));
  return total;
};

interface CountTenantsCreatedSinceOpts {
  kind: TenantKind;
  /** The ISO moment the count starts at. */
  since: string;
}

/** How many tenants of `kind` were created since `since`; a removed tenant no longer counts. */
export const countTenantsCreatedSince = async (ctx: DbContext, { kind, since }: CountTenantsCreatedSinceOpts) => {
  const [{ total }] = await ctx.var.db
    .select({ total: count() })
    .from(tenantsTable)
    .where(and(eq(tenantsTable.kind, kind), gte(tenantsTable.createdAt, since)));
  return total;
};

/** Inserts a tenant and answers it with its stored restrictions laid over the config. */
export const insertTenant = async (ctx: DbContext, { values }: { values: InsertTenantModel }): Promise<TenantModel> => {
  const [tenant] = await writeTransaction(ctx, (txCtx) => txCtx.var.db.insert(tenantsTable).values(values).returning());
  return { ...tenant, restrictions: normalizeRestrictions(tenant.restrictions) };
};

interface UpdateTenantOpts {
  id: string;
  values: Omit<Partial<InsertTenantModel>, 'kind' | 'statusChangedAt' | 'updatedAt' | 'updatedBy'>;
  /** Null for a write of the server's own. */
  by: ActorId | null;
}

/**
 * Writes `values` with the stamps; a changed `status` also moves `statusChangedAt` to the same moment.
 * @returns The tenant's response columns, or undefined for an unknown id.
 */
export const updateTenant = async (ctx: DbContext, { id, values, by }: UpdateTenantOpts) => {
  const at = getIsoDate();
  const statusChangedAt =
    values.status === undefined
      ? {}
      : {
          statusChangedAt: sql<string>`CASE WHEN ${tenantsTable.status} IS DISTINCT FROM ${values.status} THEN ${at} ELSE ${tenantsTable.statusChangedAt} END`,
        };
  const rows = await writeTransaction(ctx, (txCtx) =>
    txCtx.var.db
      .update(tenantsTable)
      .set({ ...values, ...statusChangedAt, ...updateStamps(by, at) })
      .where(eq(tenantsTable.id, id))
      .returning(tenantColumns),
  );
  return rows.at(0);
};

interface DueTenantsOpts {
  /** Tenants deleted before this ISO moment are due. */
  deletedBefore: string;
  /** Tenants whose `expiresAt` lies before this ISO moment are due. */
  now: string;
}

/** The sweep's list condition; `remove_due_tenant` checks its own condition again before each delete. */
const dueForRemoval = ({ deletedBefore, now }: DueTenantsOpts) =>
  or(and(eq(tenantsTable.status, 'deleted'), lt(tenantsTable.statusChangedAt, deletedBefore)), lt(tenantsTable.expiresAt, now));

/** Tenants deleted before `deletedBefore` or expired before `now`, each with its organization's name or null for none. */
export const findDueTenants = async (ctx: DbContext, opts: DueTenantsOpts) =>
  ctx.var.db
    .select({ ...pick(tenantsTable, ['id', 'kind', 'status', 'statusChangedAt', 'expiresAt']), organizationName: organizationsTable.name })
    .from(tenantsTable)
    .leftJoin(organizationsTable, eq(organizationsTable.tenantId, tenantsTable.id))
    .where(dueForRemoval(opts));

/**
 * Removes a due tenant with its organization, service accounts, API keys and connections, and queues its stored files.
 * The tenant row is locked and dueness read again: a tenant restored or given more time since the listing stays,
 * and a restore that comes later waits for the removal, then finds no row.
 * @returns Whether the tenant was still due and is removed.
 */
export const removeDueTenant = async (ctx: DbContext, { tenantId }: { tenantId: string }): Promise<boolean> =>
  writeTransaction(ctx, async ({ var: { db: tx } }) => {
    const { rows } = await tx.execute<{ removed: boolean }>(sql`SELECT public.remove_due_tenant(${tenantId}) AS removed`);
    return rows[0].removed;
  });
