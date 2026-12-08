import type { z } from '@hono/zod-openapi';
import { and, count, eq, exists, inArray, lte, ne, notExists, or, type SQL, sql } from 'drizzle-orm';
import { type AnyPgColumn, alias } from 'drizzle-orm/pg-core';
import { type Access, type ChannelEntityType, type EntityRole, entityIdColumnName } from 'shared';
import type { ActorBinding, DbContext, OrgContext } from '#/core/context';
import { AppError } from '#/core/error';
import { keepOrganizationAdminConstraint } from '#/db/membership-rules';
import type { ActorId, UserId } from '#/db/utils/ids';
import { exactTotal, resolveListTotal } from '#/db/utils/list-total';
import { updateStamps } from '#/db/utils/stamps';
import { writeTransaction } from '#/db/write-transaction';
import { constraintErrorType } from '#/lib/error';
import { actorsTable } from '#/modules/actors/actors-db';
import { lastPostedAtOrder, type MemberStatReads, memberCountsSelect } from '#/modules/memberships/helpers/member-counts';
import { membershipBaseSelect } from '#/modules/memberships/helpers/select';
import { deleteOpenInvitationsOfRemoved } from '#/modules/memberships/invitations-queries';
import { type InsertMembershipModel, membershipsTable } from '#/modules/memberships/memberships-db';
import type { memberListQuerySchema } from '#/modules/memberships/memberships-schema';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { emailsTable } from '#/modules/user/emails-db';
import { lastSeenOrder, memberSelect, userActorJoin } from '#/modules/user/helpers/select';
import { usersTable } from '#/modules/user/user-db';
import type { ChannelRow } from '#/permissions/read-grants';
import { readableMembershipsWhere } from '#/permissions/visible-people';
import { minimalBaseColumns, toMinimalBase, type UserMinimalBase } from '#/schemas/minimal-base';
import { getOrderColumns } from '#/utils/order-column';
import { searchFilter } from '#/utils/sql';

interface CountMembershipsByChannelOpts {
  channelType: ChannelEntityType;
  channelId: string;
}

/** The number of memberships of one channel. */
export const countMembershipsByChannel = async (ctx: DbContext, { channelType, channelId }: CountMembershipsByChannelOpts) => {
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

/**
 * The accounts behind invited addresses, one row per address an account holds: its primary address, its membership
 * of the channel (with the role), whether it is a member of the organization and whether the inviter sees it there.
 * Addresses no account holds have no row. One statement for every address: a visible and an unseen member take as long.
 */
export const findInviteeAccounts = async (ctx: { var: Pick<OrgContext['var'], 'db' | 'organizationId'> }, opts: FindInviteeAccountsOpts) => {
  const { emails, channelType, channelId, access } = opts;
  const { db, organizationId } = ctx.var;
  const orgMemberships = alias(membershipsTable, 'org_memberships');

  return db
    .select({
      email: emailsTable.email,
      userId: usersTable.id,
      primaryEmail: usersTable.email,
      membershipId: membershipsTable.id,
      membershipRole: membershipsTable.role,
      orgMembershipId: orgMemberships.id,
      visible: sql<boolean>`${exists(
        db
          .select({ id: membershipsTable.id })
          .from(membershipsTable)
          .where(and(eq(membershipsTable.userId, usersTable.id), readableMembershipsWhere(access, [organizationId]))),
      )}`,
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

/** Each account's name and language by its id, for a mail that greets an invited account and reads in its language. */
export const findAccountNamesAndLanguages = async (ctx: DbContext, { userIds }: { userIds: string[] }) => {
  if (!userIds.length) return new Map<string, { name: string; languageCode: string }>();
  const rows = await ctx.var.db
    .select({ id: usersTable.id, name: usersTable.name, languageCode: usersTable.languageCode })
    .from(usersTable)
    .where(inArray(usersTable.id, userIds));
  return new Map(rows.map(({ id, name, languageCode }) => [id, { name, languageCode }]));
};

/** A membership of the request's organization by id, as `MembershipBase`; one of another organization reads as missing. */
export const findMembershipByIdInOrg = async (ctx: OrgContext, { membershipId }: { membershipId: string }) => {
  const { db, organizationId } = ctx.var;
  const [membership] = await db
    .select(membershipBaseSelect)
    .from(membershipsTable)
    .where(and(eq(membershipsTable.id, membershipId), eq(membershipsTable.organizationId, organizationId)))
    .limit(1);
  return membership;
};

/** The channel's memberships of these users, as `MembershipBase`; a user without one has no row. */
export const findMembershipsByUserIdsAndChannel = async (ctx: DbContext, { userIds, channelId }: { userIds: string[]; channelId: string }) =>
  ctx.var.db
    .select(membershipBaseSelect)
    .from(membershipsTable)
    .where(and(inArray(membershipsTable.userId, userIds), eq(membershipsTable.channelId, channelId)));

/**
 * The memberships of these users in one organization, as `MembershipBase`, locked in id order until the caller's
 * transaction ends: a change of one in flight commits first. Two callers that lock rows in common take them in the same
 * order: they wait in turn and never deadlock.
 */
export const lockMembershipsOfUsers = async (ctx: DbContext, { userIds, organizationId }: { userIds: string[]; organizationId: string }) =>
  ctx.var.db
    .select(membershipBaseSelect)
    .from(membershipsTable)
    .where(and(eq(membershipsTable.organizationId, organizationId), inArray(membershipsTable.userId, userIds)))
    .orderBy(membershipsTable.id)
    .for('no key update');

/**
 * Sets a membership's role, written by `by`, and clears its brought-along mark; for a server flow that already read the
 * row, outside any organization scope.
 */
export const updateMembershipRole = async (ctx: DbContext, { id, role, by }: { id: string; role: EntityRole; by: ActorId }) => {
  await writeTransaction(ctx, (txCtx) =>
    txCtx.var.db
      .update(membershipsTable)
      .set({ role, broughtAlong: false, ...updateStamps(by) })
      .where(eq(membershipsTable.id, id)),
  );
};

/** Clears the brought-along mark of these users' memberships in the channel, written by `by`; none marked writes nothing. */
export const clearBroughtAlong = async (ctx: DbContext, { userIds, channelId, by }: { userIds: UserId[]; channelId: string; by: ActorId }) => {
  if (!userIds.length) return;
  await writeTransaction(ctx, (txCtx) =>
    txCtx.var.db
      .update(membershipsTable)
      .set({ broughtAlong: false, ...updateStamps(by) })
      .where(and(inArray(membershipsTable.userId, userIds), eq(membershipsTable.channelId, channelId), eq(membershipsTable.broughtAlong, true))),
  );
};

/**
 * Deletes memberships by id, only those of the request's organization; an organization membership takes its user's memberships below it along.
 * The open invitations bound to their users in those channels and below go with them (`deleteOpenInvitationsOfRemoved`).
 * A row named with the role its caller read goes only while it still holds that role.
 * @returns Every membership it deleted, those below included.
 * @throws AppError 409 `write_conflict` when a row named with its role has gone or holds another: nothing is deleted.
 */
export const deleteMembershipsByIds = async (
  ctx: { var: Pick<OrgContext['var'], 'db' | 'organizationId'> },
  { rows }: { rows: { id: string; heldRole?: EntityRole }[] },
) => {
  // No row named: without it the condition below would name every organization membership.
  if (!rows.length) return [];
  const ofOrganization = eq(membershipsTable.organizationId, ctx.var.organizationId);
  const named = or(
    ...rows.map(({ id, heldRole }) => and(eq(membershipsTable.id, id), heldRole === undefined ? undefined : eq(membershipsTable.role, heldRole))),
  );
  return writeTransaction(ctx, async ({ var: { db } }) => {
    const leaving = db
      .select({ userId: membershipsTable.userId })
      .from(membershipsTable)
      .where(and(named, ofOrganization, eq(membershipsTable.channelType, 'organization')));
    const deleted = await db
      .delete(membershipsTable)
      .where(and(ofOrganization, or(named, inArray(membershipsTable.userId, leaving))))
      .returning({
        id: membershipsTable.id,
        userId: membershipsTable.userId,
        channelType: membershipsTable.channelType,
        channelId: membershipsTable.channelId,
      });
    const changed = rows.filter((row) => row.heldRole !== undefined && !deleted.some((gone) => gone.id === row.id));
    if (changed.length)
      throw new AppError(409, 'write_conflict', 'warn', { entityType: 'user', meta: { memberships: changed.map((row) => row.id) } });
    await deleteOpenInvitationsOfRemoved({ var: { db } }, { removed: deleted });
    return deleted;
  });
};

/**
 * Deletes an organization membership at `role` when its user holds no other membership in the organization, checked in
 * the delete itself: a membership or a role committed since the caller read the row keeps it.
 * @returns Whether it went.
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
      .returning({ id: membershipsTable.id });
  });
  return gone.length > 0;
};

/** A menu parent's channel type and the types its menu lists under it, whose memberships bring along the parent's. */
export interface MenuParentTypes {
  channelType: ChannelEntityType;
  childTypes: ChannelEntityType[];
}

const kept = alias(membershipsTable, 'kept');
/** Joins `kept` to the holder of a `membershipsTable` row, in its organization. */
const ofSameHolder = and(eq(kept.userId, membershipsTable.userId), eq(kept.organizationId, membershipsTable.organizationId));

/**
 * A filter on `membershipsTable`: a menu parent's row whose holder has no membership of a menu child under it.
 * @returns Undefined when the menu nests nothing below the organization.
 */
const unheldMenuParentWhere = (ctx: DbContext, menuParents: MenuParentTypes[]): SQL | undefined =>
  or(
    ...menuParents.map(({ channelType, childTypes }) => {
      // Named by its database name: the column exists only where the hierarchy declares the parent's type.
      const parentIdOfChild = sql`${sql.identifier('kept')}.${sql.identifier(entityIdColumnName(channelType))}`;
      const child = ctx.var.db
        .select({ id: kept.id })
        .from(kept)
        .where(and(ofSameHolder, inArray(kept.channelType, childTypes), sql`${parentIdOfChild} = ${membershipsTable.channelId}`));
      return and(eq(membershipsTable.channelType, channelType), notExists(child));
    }),
  );

/** A filter on `membershipsTable`: the organization's row of a holder with no other membership in it. */
const unheldSeatWhere = (ctx: DbContext): SQL | undefined => {
  const other = ctx.var.db
    .select({ id: kept.id })
    .from(kept)
    .where(and(ofSameHolder, ne(kept.id, membershipsTable.id)));
  return and(eq(membershipsTable.channelType, 'organization'), notExists(other));
};

/**
 * The users who hold a brought-along membership in the organization that nothing brings along any more, each once:
 * those `deleteUnheldBroughtAlongMemberships` has a row to end for. It takes no lock: the delete checks again.
 */
export const findHoldersOfUnheldBroughtAlongMemberships = async (
  ctx: DbContext,
  { organizationId, menuParents }: { organizationId: string; menuParents: MenuParentTypes[] },
): Promise<UserId[]> => {
  const rows = await ctx.var.db
    .selectDistinct({ userId: membershipsTable.userId })
    .from(membershipsTable)
    .where(
      and(
        eq(membershipsTable.organizationId, organizationId),
        eq(membershipsTable.broughtAlong, true),
        or(unheldMenuParentWhere(ctx, menuParents), unheldSeatWhere(ctx)),
      ),
    );
  return rows.map(({ userId }) => userId);
};

/**
 * Deletes the user's brought-along memberships in the organization that nothing brings along any more: a menu parent's
 * once they hold no membership of a menu child under it, then the organization's once they hold no other in it. It
 * first locks the user's memberships in the organization, as `insertMemberships` does, and checks in the deletes after
 * it: a membership an insert committed, or a mark cleared since, keeps the row. An organization membership the
 * organization keeps as its last admin (`memberships_keep_org_admin`) stays, and loses its mark.
 * @returns The memberships it deleted.
 */
export const deleteUnheldBroughtAlongMemberships = async (
  ctx: DbContext,
  { organizationId, userId, menuParents }: { organizationId: string; userId: UserId; menuParents: MenuParentTypes[] },
) => {
  const marked = and(
    eq(membershipsTable.organizationId, organizationId),
    eq(membershipsTable.userId, userId),
    eq(membershipsTable.broughtAlong, true),
  );
  const ended = { id: membershipsTable.id, userId: membershipsTable.userId };

  return writeTransaction(ctx, async ({ var: { db } }) => {
    await lockMembershipsOfUsers({ var: { db } }, { userIds: [userId], organizationId });
    const unheldParent = unheldMenuParentWhere({ var: { db } }, menuParents);
    const parents = unheldParent ? await db.delete(membershipsTable).where(and(marked, unheldParent)).returning(ended) : [];

    const unheldSeat = and(marked, unheldSeatWhere({ var: { db } }));
    try {
      // The admin rule checks at the delete, in a savepoint: its refusal rolls back the delete alone.
      const organizations = await db.transaction(async (savepoint) => {
        await savepoint.execute(sql`SET CONSTRAINTS ${sql.identifier(keepOrganizationAdminConstraint)} IMMEDIATE`);
        return savepoint.delete(membershipsTable).where(unheldSeat).returning(ended);
      });
      return [...parents, ...organizations];
    } catch (error) {
      if (constraintErrorType(error) !== 'last_admin') throw error;
      await db
        .update(membershipsTable)
        .set({ broughtAlong: false, ...updateStamps(null) })
        .where(unheldSeat);
      return parents;
    }
  });
};

/**
 * Updates a membership of the request's organization and returns the row; null when none has the id, or, given
 * `heldRole`, when its role is no longer the one the caller read.
 */
export const updateMembership = async (
  ctx: OrgContext,
  { id, values, heldRole }: { id: string; values: Partial<typeof membershipsTable.$inferInsert>; heldRole?: EntityRole },
) => {
  const [updated] = await writeTransaction(ctx, ({ var: { db, organizationId } }) =>
    db
      .update(membershipsTable)
      .set(values)
      .where(
        and(
          eq(membershipsTable.id, id),
          eq(membershipsTable.organizationId, organizationId),
          heldRole === undefined ? undefined : eq(membershipsTable.role, heldRole),
        ),
      )
      .returning(),
  );
  return updated ?? null;
};

interface FindMembersPaginatedOpts extends Pick<z.infer<typeof memberListQuerySchema>['orderBy'], 'sort' | 'order'> {
  organizationId: string;
  channel: ChannelRow;
  channelType: ChannelEntityType;
  /** The caller, whose whole-subtree reads decide which membership counts it gets. */
  access: Access<ActorBinding>;
  /** The stat rows the caller may list, which the product counts and the `lastPostedAt` order read. */
  statReads: MemberStatReads;
  q?: string;
  offset: number;
  limit: number;
  role?: EntityRole;
  userIds?: string[];
  /** Per-member counts on the page rows (`memberCountsSelect`). */
  includeCounts?: boolean;
  /** Each member's MFA switch; the caller decides who may see it. */
  includeMfa?: boolean;
}

/** A page of a channel's members, each user with its membership, and the total. */
export const findMembersPaginated = async (ctx: DbContext, opts: FindMembersPaginatedOpts) => {
  const { db } = ctx.var;
  const { organizationId, channel, channelType, access, statReads, q, sort, order, offset, limit, role, userIds, includeCounts, includeMfa } = opts;

  const search = searchFilter([usersTable.name, usersTable.email], q);

  const membersFilters: SQL[] = [
    eq(membershipsTable.organizationId, organizationId),
    eq(membershipsTable.channelId, channel.id),
    eq(membershipsTable.channelType, channelType),
  ];

  if (role) membersFilters.push(eq(membershipsTable.role, role));
  if (userIds?.length) membersFilters.push(inArray(usersTable.id, userIds));

  const orderBy = getOrderColumns({
    sort,
    order,
    columns: {
      id: usersTable.id,
      name: usersTable.name,
      email: usersTable.email,
      createdAt: usersTable.createdAt,
      lastSeenAt: lastSeenOrder,
      role: membershipsTable.role,
      // Latest live product row by the member in the viewed channel
      lastPostedAt: lastPostedAtOrder(channelType, channel.id, statReads),
    },
    tieBreaker: usersTable.id,
  });

  const membersQuery = db
    .select({
      ...memberSelect,
      membership: membershipBaseSelect,
      // Per-member insight counts on the page rows only; the total below stays free of the subqueries
      ...(includeCounts && { counts: memberCountsSelect(access, channelType, channel, statReads) }),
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

  // Totals count over a slim id-only query, so include=counts never evaluates its subqueries channel-wide
  const totalQuery = db
    .select({ id: usersTable.id })
    .from(usersTable)
    .innerJoin(membershipsTable, eq(membershipsTable.userId, usersTable.id))
    .where(and(...membersFilters, search));

  return resolveListTotal(itemsQuery, exactTotal(db.select({ total: count() }).from(totalQuery.as('members'))));
};

interface FindMemberPreviewsByChannelsOpts {
  channelType: ChannelEntityType;
  channelIds: string[];
  role: EntityRole;
  limit: number;
}

/**
 * Member previews for a set of channels in one batched query: the first `limit` members per channel with the given
 * role, oldest membership first. Overflow counts come from the `m:c:{role}` counters, so previews need no second query.
 */
export const findMemberPreviewsByChannels = async (ctx: DbContext, { channelType, channelIds, role, limit }: FindMemberPreviewsByChannelsOpts) => {
  const { db } = ctx.var;
  const previews = new Map<string, UserMinimalBase[]>();
  if (!channelIds.length) return previews;

  // Rank members per channel so a single query returns at most `limit` rows per channel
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

  // Group per channel, preserving the createdAt order from the window function
  for (const { channelId, ...user } of rows) {
    const list = previews.get(channelId) ?? [];
    list.push(toMinimalBase('user', user));
    previews.set(channelId, list);
  }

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

/** Inserts membership rows and returns them as `MembershipBase`. */
export const insertMembershipRows = async (ctx: DbContext, { values }: InsertMembershipRowsOpts) =>
  writeTransaction(ctx, (txCtx) => txCtx.var.db.insert(membershipsTable).values(values).returning(membershipBaseSelect));

/** Inserts the membership rows that do not exist yet; the unique constraint skips the others. */
export const insertMissingMembershipRows = async (ctx: DbContext, { values }: InsertMembershipRowsOpts) => {
  await writeTransaction(ctx, (txCtx) => txCtx.var.db.insert(membershipsTable).values(values).onConflictDoNothing());
};

/** Admits a row whose tenant, which `tenantId` names, is not deleted: an organization deleted by its admin leaves every member's list at once. */
export const inUndeletedTenant = (tenantId: AnyPgColumn) =>
  sql`NOT EXISTS (SELECT 1 FROM ${tenantsTable} WHERE ${tenantsTable.id} = ${tenantId} AND ${tenantsTable.status} = 'deleted')`;

/**
 * Every membership of these users that counts, as a session reads its own (`loadMemberships`): in any organization, or
 * in `organizationId` alone when given.
 */
export const findMembershipsByUserIds = async (ctx: DbContext, { userIds, organizationId }: { userIds: string[]; organizationId?: string }) =>
  ctx.var.db
    .select()
    .from(membershipsTable)
    .where(
      and(
        inArray(membershipsTable.userId, userIds),
        organizationId === undefined ? undefined : eq(membershipsTable.organizationId, organizationId),
        inUndeletedTenant(membershipsTable.tenantId),
      ),
    );

interface TenantMembersOpts {
  tenantId: string;
}

/** Whether the user holds a membership in the tenant, whether or not the tenant admits their sign-in. */
export const holdsMembershipInTenant = async (ctx: DbContext, { userId, tenantId }: { userId: string; tenantId: string }): Promise<boolean> => {
  const [row] = await ctx.var.db
    .select({ id: membershipsTable.id })
    .from(membershipsTable)
    .where(and(eq(membershipsTable.userId, userId), eq(membershipsTable.tenantId, tenantId)))
    .limit(1);
  return !!row;
};

/** The ids of the users who hold a membership in the tenant, each once. */
export const findMemberUserIdsByTenant = async (ctx: DbContext, { tenantId }: TenantMembersOpts): Promise<string[]> => {
  const rows = await ctx.var.db
    .selectDistinct({ userId: membershipsTable.userId })
    .from(membershipsTable)
    .where(eq(membershipsTable.tenantId, tenantId));
  return rows.map(({ userId }) => userId);
};

/**
 * Gives every member of the tenant a new `actors.bindings_version`, as a membership write does through its trigger, so
 * their cached memberships reload: `loadMemberships` reads the tenant's status, which no membership trigger sees change.
 * @returns The members' user ids.
 */
export const rotateTenantMemberBindings = async (ctx: DbContext, { tenantId }: TenantMembersOpts): Promise<string[]> => {
  const rotated = await ctx.var.db
    .update(actorsTable)
    .set({ bindingsVersion: sql`gen_random_uuid()` })
    .where(
      inArray(
        actorsTable.id,
        ctx.var.db.select({ id: membershipsTable.userId }).from(membershipsTable).where(eq(membershipsTable.tenantId, tenantId)),
      ),
    )
    .returning({ id: actorsTable.id });
  return rotated.map(({ id }) => id);
};

/** The organizations in which the caller sees the user: where it may read one of the user's membership rows. */
export const findOrganizationIdsWhereSeen = async (ctx: DbContext, { userId, access }: { userId: string; access: Access<ActorBinding> }) => {
  const rows = await ctx.var.db
    .selectDistinct({ organizationId: membershipsTable.organizationId })
    .from(membershipsTable)
    .where(and(eq(membershipsTable.userId, userId), readableMembershipsWhere(access)));
  return rows.map(({ organizationId }) => organizationId);
};
