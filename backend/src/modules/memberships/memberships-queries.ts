// review:unreviewed

import { and, count, eq, exists, inArray, lte, ne, notExists, or, type SQL, sql } from 'drizzle-orm';
import { type AnyPgColumn, alias } from 'drizzle-orm/pg-core';
import type { Access, ChannelEntityType, EntityRole } from 'shared';
import { AppError } from '#/core/app-error';
import type { ActorBinding, DbContext, OrgContext } from '#/core/context';
import type { ActorId } from '#/db/utils/ids';
import { cappedTotal, resolveListTotal } from '#/db/utils/list-total';
import { updateStamps } from '#/db/utils/stamps';
import { writeTransaction } from '#/db/write-transaction';
import { actorsTable } from '#/modules/actors/actors-db';
import { lastPostedAtOrder, type MemberCountReads, memberCountsSelect } from '#/modules/memberships/helpers/member-counts';
import { membershipBaseSelect } from '#/modules/memberships/helpers/select';
import { deleteOpenInvitationsOfRemoved } from '#/modules/memberships/invitations-queries';
import { type InsertMembershipModel, type MembershipModel, membershipsTable } from '#/modules/memberships/memberships-db';
import type { memberListQuerySchema } from '#/modules/memberships/memberships-schema';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { emailsTable } from '#/modules/user/emails-db';
import { lastSeenOrder, memberSelect, userActorJoin } from '#/modules/user/helpers/select';
import { usersTable } from '#/modules/user/user-db';
import type { ChannelRow } from '#/permissions/read-grants';
import { readableMembershipsWhere } from '#/permissions/readable-people';
import type { OrderBy } from '#/schemas/common-schemas';
import { minimalBaseColumns, toMinimalBase, type UserMinimalBase } from '#/schemas/minimal-base';
import { getOrderColumns } from '#/utils/order-column';
import { searchWhere } from '#/utils/text-search-where';

/** The number of memberships of one channel. */
export const countMembershipsByChannel = async (ctx: DbContext, { channelType, channelId }: Pick<MembershipModel, 'channelType' | 'channelId'>) => {
  const [{ total }] = await ctx.var.db
    .select({ total: count() })
    .from(membershipsTable)
    .where(and(eq(membershipsTable.channelType, channelType), eq(membershipsTable.channelId, channelId)));
  return total;
};

interface FindInviteeAccountsOpts {
  emails: string[];
  channelType: ChannelEntityType;
  channelId: string;
  /** The inviter, whose read of people in this organization decides `visible`. */
  access: Access<ActorBinding>;
}

/** One row per address an account holds, in one statement: a visible and an unseen member take the same time. */
export const findInviteeAccounts = async (ctx: { var: Pick<OrgContext['var'], 'db' | 'organizationId'> }, opts: FindInviteeAccountsOpts) => {
  const { emails, channelType, channelId, access } = opts;
  const { db, organizationId } = ctx.var;
  const orgMemberships = alias(membershipsTable, 'org_memberships');
  // Whether the account holds a membership the inviter reads.
  const visible = sql<boolean>`${exists(
    db
      .select({ id: membershipsTable.id })
      .from(membershipsTable)
      .where(and(eq(membershipsTable.userId, usersTable.id), readableMembershipsWhere(access, [organizationId]))),
  )}`;

  return db
    .select({
      email: emailsTable.email,
      userId: usersTable.id,
      primaryEmail: usersTable.email,
      membershipId: membershipsTable.id,
      membershipRole: membershipsTable.role,
      orgMembershipId: orgMemberships.id,
      visible,
    })
    .from(emailsTable)
    .innerJoin(usersTable, eq(usersTable.id, emailsTable.userId))
    .leftJoin(
      membershipsTable,
      and(eq(membershipsTable.userId, usersTable.id), eq(membershipsTable.channelType, channelType), eq(membershipsTable.channelId, channelId)),
    )
    .leftJoin(
      orgMemberships,
      and(eq(orgMemberships.userId, usersTable.id), eq(orgMemberships.channelType, 'organization'), eq(orgMemberships.channelId, organizationId)),
    )
    .where(inArray(emailsTable.email, emails));
};

/** Each account's name and language code, keyed by user id. */
export const findAccountNamesAndLanguages = async (ctx: DbContext, { userIds }: { userIds: string[] }) => {
  if (!userIds.length) return new Map<string, { name: string; languageCode: string }>();
  const rows = await ctx.var.db
    .select({ id: usersTable.id, name: usersTable.name, languageCode: usersTable.languageCode })
    .from(usersTable)
    .where(inArray(usersTable.id, userIds));
  return new Map(rows.map(({ id, name, languageCode }) => [id, { name, languageCode }]));
};

/** A membership of the request's organization by id; one of another organization counts as missing. */
export const findMembershipByIdInOrg = async (ctx: OrgContext, { membershipId }: { membershipId: string }) => {
  const { db, organizationId } = ctx.var;
  const rows = await db
    .select(membershipBaseSelect)
    .from(membershipsTable)
    .where(and(eq(membershipsTable.id, membershipId), eq(membershipsTable.organizationId, organizationId)))
    .limit(1);
  return rows.at(0);
};

/** The channel's memberships of these users, as `MembershipBase`; a user without one has no row. */
export const findMembershipsByUserIdsAndChannel = async (ctx: DbContext, { userIds, channelId }: { userIds: string[]; channelId: string }) =>
  ctx.var.db
    .select(membershipBaseSelect)
    .from(membershipsTable)
    .where(and(inArray(membershipsTable.userId, userIds), eq(membershipsTable.channelId, channelId)));

/** Locks these users' memberships in the organization in id order: two callers wait in turn and never deadlock. */
export const lockMembershipsOfUsers = async (ctx: DbContext, { userIds, organizationId }: { userIds: string[]; organizationId: string }) =>
  ctx.var.db
    .select(membershipBaseSelect)
    .from(membershipsTable)
    .where(and(eq(membershipsTable.organizationId, organizationId), inArray(membershipsTable.userId, userIds)))
    .orderBy(membershipsTable.id)
    .for('no key update');

/** Sets the role, with no organization filter: the caller has read the row. */
export const updateMembershipRole = async (ctx: DbContext, { id, role, by }: { id: string; role: EntityRole; by: ActorId }) => {
  await writeTransaction(ctx, (txCtx) =>
    txCtx.var.db
      .update(membershipsTable)
      .set({ role, ...updateStamps(by) })
      .where(eq(membershipsTable.id, id)),
  );
};

/**
 * Deletes memberships of the request's organization by id; an organization one removes its user's memberships below.
 * @returns Every membership it deleted.
 * @throws AppError 409 `write_conflict` when a row listed with its role has gone or holds another: nothing is deleted.
 */
export const deleteMembershipsByIds = async (
  ctx: { var: Pick<OrgContext['var'], 'db' | 'organizationId'> },
  { rows }: { rows: { id: string; checkedRole?: EntityRole }[] },
) => {
  // Without this return, the conditions below would match every membership of the organization.
  if (!rows.length) return [];
  const ofOrganization = eq(membershipsTable.organizationId, ctx.var.organizationId);
  const named = or(
    ...rows.map(({ id, checkedRole }) =>
      and(eq(membershipsTable.id, id), checkedRole === undefined ? undefined : eq(membershipsTable.role, checkedRole)),
    ),
  );
  return writeTransaction(ctx, async ({ var: { db, organizationId } }) => {
    const ids = rows.map(({ id }) => id);
    // Before the delete, in the order an insert takes its locks: the two never deadlock.
    const holders = await db
      .selectDistinct({ userId: membershipsTable.userId })
      .from(membershipsTable)
      .where(and(ofOrganization, inArray(membershipsTable.id, ids)));
    await lockMembershipsOfUsers({ var: { db } }, { userIds: holders.map(({ userId }) => userId), organizationId });
    const leaving = db
      .select({ userId: membershipsTable.userId })
      .from(membershipsTable)
      .where(and(named, ofOrganization, eq(membershipsTable.channelType, 'organization')));
    const deleted = await db
      .delete(membershipsTable)
      .where(and(ofOrganization, or(named, inArray(membershipsTable.userId, leaving))))
      .returning();
    const changed = rows.filter((row) => row.checkedRole !== undefined && !deleted.some((gone) => gone.id === row.id));
    if (changed.length)
      throw new AppError(409, 'write_conflict', 'warn', { entityType: 'user', meta: { memberships: changed.map((row) => row.id) } });
    await deleteOpenInvitationsOfRemoved({ var: { db } }, { removed: deleted });
    return deleted;
  });
};

/**
 * Deletes an organization membership still at `role` whose user holds no other membership in the organization.
 * Checked in the delete itself: a membership or role committed since the caller's read keeps the row.
 * @returns The membership it deleted, undefined when the row stays.
 */
export const deleteLoneOrganizationMembership = async (ctx: DbContext, { id, role }: { id: string; role: EntityRole }) => {
  const others = alias(membershipsTable, 'others');
  const gone = await writeTransaction(ctx, ({ var: { db } }) => {
    const otherMembership = db
      .select({ id: others.id })
      .from(others)
      .where(
        and(
          eq(others.userId, membershipsTable.userId),
          eq(others.organizationId, membershipsTable.organizationId),
          ne(others.id, membershipsTable.id),
        ),
      );
    return db
      .delete(membershipsTable)
      .where(
        and(
          eq(membershipsTable.id, id),
          eq(membershipsTable.channelType, 'organization'),
          eq(membershipsTable.role, role),
          notExists(otherMembership),
        ),
      )
      .returning();
  });
  return gone.at(0);
};

/** Updates a membership of the request's organization; null when none has the id or its role is not `checkedRole`. */
export const updateMembership = async (
  ctx: OrgContext,
  { id, values, checkedRole }: { id: string; values: Partial<InsertMembershipModel>; checkedRole?: EntityRole },
) => {
  const rows = await writeTransaction(ctx, ({ var: { db, organizationId } }) =>
    db
      .update(membershipsTable)
      .set(values)
      .where(
        and(
          eq(membershipsTable.id, id),
          eq(membershipsTable.organizationId, organizationId),
          checkedRole === undefined ? undefined : eq(membershipsTable.role, checkedRole),
        ),
      )
      .returning(),
  );
  return rows.at(0) ?? null;
};

interface FindMembersPageOpts extends OrderBy<typeof memberListQuerySchema> {
  organizationId: string;
  channel: ChannelRow;
  channelType: ChannelEntityType;
  /** The caller, whose whole-channel reads decide which membership counts it gets. */
  access: Access<ActorBinding>;
  /** The count rows the caller may list. */
  countReads: MemberCountReads;
  q?: string;
  offset: number;
  limit: number;
  role?: EntityRole;
  userIds?: string[];
  /** Per-member counts on the page rows. */
  includeCounts?: boolean;
  /** Each member's MFA switch; the caller decides who may see it. */
  includeMfa?: boolean;
}

/** A page of a channel's members, each user with its membership, and the total. */
export const findMembersPage = async (ctx: DbContext, opts: FindMembersPageOpts) => {
  const { db } = ctx.var;
  const { organizationId, channel, channelType, access, countReads, q, field, direction, offset, limit, role, userIds, includeCounts, includeMfa } =
    opts;

  const search = searchWhere([usersTable.name, usersTable.email], q);

  const membersFilters: SQL[] = [
    eq(membershipsTable.organizationId, organizationId),
    eq(membershipsTable.channelId, channel.id),
    eq(membershipsTable.channelType, channelType),
  ];

  if (role) membersFilters.push(eq(membershipsTable.role, role));
  if (userIds?.length) membersFilters.push(inArray(usersTable.id, userIds));

  const orderBy = getOrderColumns({
    field,
    direction,
    columns: {
      id: usersTable.id,
      name: usersTable.name,
      email: usersTable.email,
      createdAt: usersTable.createdAt,
      lastSeenAt: lastSeenOrder,
      role: membershipsTable.role,
      lastPostedAt: lastPostedAtOrder(channelType, channel.id, countReads),
    },
    tieBreaker: usersTable.id,
  });

  const membersQuery = db
    .select({
      ...memberSelect,
      membership: membershipBaseSelect,
      ...(includeCounts && { counts: memberCountsSelect(access, channelType, channel, countReads) }),
      ...(includeMfa && { mfaRequired: usersTable.mfaRequired }),
    })
    .from(usersTable)
    .innerJoin(membershipsTable, eq(membershipsTable.userId, usersTable.id))
    .innerJoin(actorsTable, userActorJoin)
    .where(and(...membersFilters, search));

  const itemsQuery = membersQuery
    .orderBy(...orderBy)
    .limit(limit)
    .offset(offset);

  // The total counts an id-only query: `include=counts` never runs its subqueries channel-wide.
  const rows = db
    .select({ id: usersTable.id })
    .from(usersTable)
    .innerJoin(membershipsTable, eq(membershipsTable.userId, usersTable.id))
    .where(and(...membersFilters, search));

  return resolveListTotal(itemsQuery, cappedTotal(db, rows), { limit, offset });
};

interface FindMemberPreviewsByChannelsOpts {
  channelType: ChannelEntityType;
  channelIds: string[];
  role: EntityRole;
  limit: number;
}

/** The first `limit` members at `role` per channel, oldest first; overflow counts come from `m:c:{role}` counters. */
export const findMemberPreviewsByChannels = async (ctx: DbContext, { channelType, channelIds, role, limit }: FindMemberPreviewsByChannelsOpts) => {
  const { db } = ctx.var;
  const previews = new Map<string, UserMinimalBase[]>();
  if (!channelIds.length) return previews;

  const rowNumber = sql<number>`row_number() over (
      partition by ${membershipsTable.channelId} order by ${membershipsTable.createdAt} asc
    )`.as('row_number');

  const rankedMembers = db
    .select({
      channelId: membershipsTable.channelId,
      ...minimalBaseColumns(usersTable),
      rowNumber,
    })
    .from(membershipsTable)
    .innerJoin(usersTable, eq(usersTable.id, membershipsTable.userId))
    .where(and(eq(membershipsTable.channelType, channelType), inArray(membershipsTable.channelId, channelIds), eq(membershipsTable.role, role)))
    .as('ranked_members');

  const rows = await db
    .select({ channelId: rankedMembers.channelId, ...minimalBaseColumns(rankedMembers) })
    .from(rankedMembers)
    .where(lte(rankedMembers.rowNumber, limit))
    .orderBy(rankedMembers.channelId, rankedMembers.rowNumber);

  for (const { channelId, ...user } of rows) previews.getOrInsertComputed(channelId, () => []).push(toMinimalBase('user', user));

  return previews;
};

/** Each user's highest membership `displayOrder`, the baseline for the next; a user without memberships has no row. */
export const findMaxDisplayOrders = async (ctx: DbContext, { userIds }: { userIds: string[] }) => {
  // Grouped by user, so max() covers at least one notNull displayOrder: drizzle's max() would type it nullable.
  return ctx.var.db
    .select({ userId: membershipsTable.userId, maxOrder: sql<number>`max(${membershipsTable.displayOrder})`.mapWith(Number) })
    .from(membershipsTable)
    .where(inArray(membershipsTable.userId, userIds))
    .groupBy(membershipsTable.userId);
};

interface InsertMembershipRowsOpts {
  values: InsertMembershipModel[];
}

/** Inserts membership rows and returns them. */
export const insertMembershipRows = async (ctx: DbContext, { values }: InsertMembershipRowsOpts) =>
  writeTransaction(ctx, (txCtx) => txCtx.var.db.insert(membershipsTable).values(values).returning());

/** Inserts the membership rows that do not exist yet and returns those; the unique constraint skips the others. */
export const insertMissingMembershipRows = async (ctx: DbContext, { values }: InsertMembershipRowsOpts) =>
  writeTransaction(ctx, (txCtx) => txCtx.var.db.insert(membershipsTable).values(values).onConflictDoNothing().returning());

/** Admits a row whose tenant is not deleted: an organization its admin deletes leaves every member's list at once. */
export const undeletedTenantWhere = (organizationId: AnyPgColumn) =>
  sql`NOT EXISTS (SELECT 1 FROM ${tenantsTable} WHERE ${tenantsTable.id} = ${organizationId} AND ${tenantsTable.status} = 'deleted')`;

/** These users' memberships that count for a session (`loadMemberships`). */
export const findMembershipsByUserIds = async (ctx: DbContext, { userIds }: { userIds: string[] }) =>
  ctx.var.db
    .select()
    .from(membershipsTable)
    .where(and(inArray(membershipsTable.userId, userIds), undeletedTenantWhere(membershipsTable.organizationId)));

/** A user's memberships in one organization, as `<membership id>:<role>` pairs joined by commas. */
export interface OrganizationGrants {
  userId: string;
  organizationId: string;
  grants: string;
}

/** What `findMembershipsByUserIds` counts, as one row per user and organization: the stream recheck reads it for every open stream. */
export const findGrantsByUserIds = async (ctx: DbContext, { userIds }: { userIds: string[] }): Promise<OrganizationGrants[]> =>
  ctx.var.db
    .select({
      userId: membershipsTable.userId,
      organizationId: membershipsTable.organizationId,
      grants: sql<string>`string_agg(${membershipsTable.id}::text || ':' || ${membershipsTable.role}, ',')`,
    })
    .from(membershipsTable)
    .where(and(inArray(membershipsTable.userId, userIds), undeletedTenantWhere(membershipsTable.organizationId)))
    .groupBy(membershipsTable.userId, membershipsTable.organizationId);

interface TenantMembersOpts {
  organizationId: string;
}

/** Whether the user holds a membership in the tenant, whether or not the tenant admits their sign-in. */
export const holdsMembershipInTenant = async (
  ctx: DbContext,
  { userId, organizationId }: TenantMembersOpts & { userId: string },
): Promise<boolean> => {
  const [row] = await ctx.var.db
    .select({ id: membershipsTable.id })
    .from(membershipsTable)
    .where(and(eq(membershipsTable.userId, userId), eq(membershipsTable.organizationId, organizationId)))
    .limit(1);
  return !!row;
};

/** The ids of the users who hold a membership in the tenant, each once. */
export const findMemberUserIdsByTenant = async (ctx: DbContext, { organizationId }: TenantMembersOpts): Promise<string[]> => {
  const rows = await ctx.var.db
    .selectDistinct({ userId: membershipsTable.userId })
    .from(membershipsTable)
    .where(eq(membershipsTable.organizationId, organizationId));
  return rows.map(({ userId }) => userId);
};

/**
 * Gives each tenant member a new `actors.bindings_version`: no membership trigger sees a tenant status change.
 * @returns The members' user ids.
 */
export const bumpTenantBindingsVersions = async (ctx: DbContext, { organizationId }: TenantMembersOpts): Promise<string[]> => {
  const bumped = await ctx.var.db
    .update(actorsTable)
    .set({ bindingsVersion: sql`gen_random_uuid()` })
    .where(
      inArray(
        actorsTable.id,
        ctx.var.db.select({ id: membershipsTable.userId }).from(membershipsTable).where(eq(membershipsTable.organizationId, organizationId)),
      ),
    )
    .returning({ id: actorsTable.id });
  return bumped.map(({ id }) => id);
};

/** The organizations in which the caller sees the user: where it may read one of the user's membership rows. */
export const findOrganizationIdsWhereSeen = async (ctx: DbContext, { userId, access }: { userId: string; access: Access<ActorBinding> }) => {
  const rows = await ctx.var.db
    .selectDistinct({ organizationId: membershipsTable.organizationId })
    .from(membershipsTable)
    .where(and(eq(membershipsTable.userId, userId), readableMembershipsWhere(access)));
  return rows.map(({ organizationId }) => organizationId);
};
