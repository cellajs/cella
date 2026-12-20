// review:unreviewed

import { and, count, countDistinct, eq, getColumns, inArray, isNull, ne, notExists, notInArray, or, type SQL, sql } from 'drizzle-orm';
import { appConfig, type ChannelEntityType, type EntityRole } from 'shared';
import type { DbContext, OrgContext } from '#/core/context';
import { AppError } from '#/core/error';
import type { UserId } from '#/db/utils/ids';
import { exactTotal, resolveListTotal } from '#/db/utils/list-total';
import { updateStamps } from '#/db/utils/stamps';
import { writeTransaction } from '#/db/write-transaction';
import { type InsertInvitationModel, type InvitationModel, type InvitationStatus, invitationsTable } from '#/modules/memberships/invitations-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import type { invitationListQuerySchema } from '#/modules/memberships/memberships-schema';
import { organizationsTable } from '#/modules/organization/organization-db';
import { servingTenantWhere } from '#/modules/tenants/tenant-serving';
import type { OrderBy } from '#/schemas/common-schemas';
import { getEntityTable } from '#/tables';
import { getIsoDate } from '#/utils/iso-date';
import { getOrderColumns } from '#/utils/order-column';
import { pick } from '#/utils/pick';

/** `statusChangedAt` moves only when the status changes. */
const statusValues = (status: InvitationStatus, at: string) => ({
  status,
  statusChangedAt: sql<string>`CASE WHEN ${invitationsTable.status} = ${status} THEN ${invitationsTable.statusChangedAt} ELSE ${at} END`,
});

interface CountInvitationSeatsOpts {
  organizationId: string;
  /** Addresses whose seat the caller counts itself: their invitations are left out. */
  exceptEmails?: string[];
}

/** Counts a seat per invited address in the organization; a declined invitation or one bound to a member holds none. */
export const countInvitationSeats = async (ctx: DbContext, { organizationId, exceptEmails = [] }: CountInvitationSeatsOpts) => {
  const { db } = ctx.var;
  const orgMembership = db
    .select({ id: membershipsTable.id })
    .from(membershipsTable)
    .where(
      and(
        eq(membershipsTable.userId, invitationsTable.userId),
        eq(membershipsTable.channelType, 'organization'),
        eq(membershipsTable.channelId, organizationId),
      ),
    );
  const [{ seats }] = await db
    .select({ seats: countDistinct(invitationsTable.email) })
    .from(invitationsTable)
    .where(
      and(
        eq(invitationsTable.organizationId, organizationId),
        ne(invitationsTable.status, 'declined'),
        notExists(orgMembership),
        exceptEmails.length ? notInArray(invitationsTable.email, exceptEmails) : undefined,
      ),
    );
  return seats;
};

/** The channel's invitations addressed to exactly these addresses, in any status. */
export const findInvitationsByEmails = async (ctx: DbContext, { emails, channelId }: { emails: string[]; channelId: string }) => {
  if (!emails.length) return [];
  return ctx.var.db
    .select(pick(invitationsTable, ['id', 'email', 'userId', 'role', 'status', 'declinedAt', 'createdAt']))
    .from(invitationsTable)
    .where(and(eq(invitationsTable.channelId, channelId), inArray(invitationsTable.email, emails)));
};

/** One invitation as {@link findInvitationsByEmails} reads it. */
export type StoredInvitation = Awaited<ReturnType<typeof findInvitationsByEmails>>[number];

/** Moves these channels' draft invitations to pending and returns them; each keeps its sender and `updatedAt`. */
export const releaseDraftInvitations = async (ctx: DbContext, { channelIds }: { channelIds: string[] }) => {
  if (!channelIds.length) return [];
  return writeTransaction(ctx, (txCtx) =>
    txCtx.var.db
      .update(invitationsTable)
      .set(statusValues('pending', getIsoDate()))
      .where(and(inArray(invitationsTable.channelId, channelIds), eq(invitationsTable.status, 'draft')))
      .returning({ id: invitationsTable.id, email: invitationsTable.email }),
  );
};

/** Stamps `emailedAt` on invitations just emailed; `by` becomes their sender, and without `by` the sender stays. */
export const stampInvitationsEmailed = async (ctx: DbContext, { ids, by }: { ids: string[]; by?: UserId }) => {
  if (!ids.length) return;
  const at = getIsoDate();
  await writeTransaction(ctx, (txCtx) =>
    txCtx.var.db
      .update(invitationsTable)
      .set({ emailedAt: at, ...(by && updateStamps(by, at)) })
      .where(inArray(invitationsTable.id, ids)),
  );
};

interface FindPendingInvitationOpts {
  id: string;
  /** Locks the row until the enclosing transaction ends: a concurrent answer, decline or resend waits. */
  forUpdate?: boolean;
}

/** A pending invitation by id that meets `where`, when given. */
export const findPendingInvitation = async (ctx: DbContext, { id, forUpdate = false }: FindPendingInvitationOpts, where?: SQL) => {
  const query = ctx.var.db
    .select()
    .from(invitationsTable)
    .where(and(eq(invitationsTable.id, id), eq(invitationsTable.status, 'pending'), where));
  const rows = forUpdate ? await query.for('update') : await query;
  return rows.at(0);
};

/** Locks the pending invitations among `ids` in id order: two batches over the same rows never deadlock. */
export const lockPendingInvitations = async (ctx: DbContext, { ids }: { ids: string[] }) => {
  if (!ids.length) return [];
  return ctx.var.db
    .select()
    .from(invitationsTable)
    .where(and(inArray(invitationsTable.id, ids), eq(invitationsTable.status, 'pending')))
    .orderBy(invitationsTable.id)
    .for('update');
};

/** A draft or pending invitation to the address; undefined when none stands. */
export const findOpenInvitationByEmail = async (ctx: DbContext, { email }: { email: string }) => {
  const rows = await ctx.var.db
    .select({ id: invitationsTable.id })
    .from(invitationsTable)
    .where(and(eq(invitationsTable.email, email), ne(invitationsTable.status, 'declined')))
    .limit(1);
  return rows.at(0);
};

/** A draft or pending invitation to the address into the organization itself: a sign-in must not pre-empt its role. */
export const findOpenOrganizationInvitation = async (ctx: DbContext, { email, organizationId }: { email: string; organizationId: string }) => {
  const rows = await ctx.var.db
    .select({ id: invitationsTable.id })
    .from(invitationsTable)
    .where(
      and(
        eq(invitationsTable.email, email),
        eq(invitationsTable.channelType, 'organization'),
        eq(invitationsTable.channelId, organizationId),
        ne(invitationsTable.status, 'declined'),
      ),
    )
    .limit(1);
  return rows.at(0);
};

/** Inserts invitations and returns the ones inserted; a row whose address the channel invited already is skipped. */
export const insertInvitations = async (ctx: DbContext, { invitations }: { invitations: InsertInvitationModel[] }) => {
  if (!invitations.length) return [];
  return writeTransaction(ctx, (txCtx) =>
    txCtx.var.db
      .insert(invitationsTable)
      .values(invitations)
      .onConflictDoNothing()
      .returning({ id: invitationsTable.id, email: invitationsTable.email }),
  );
};

/** An invitation by id, of any organization, in any status. */
export const findInvitationById = async (ctx: DbContext, { id }: { id: string }) => {
  const rows = await ctx.var.db.select().from(invitationsTable).where(eq(invitationsTable.id, id));
  return rows.at(0);
};

/** An invitation of the request's organization by id, in any status; one of another organization counts as missing. */
export const findInvitationInOrg = async (ctx: OrgContext, { id }: { id: string }) => {
  const { db, organizationId } = ctx.var;
  const rows = await db
    .select()
    .from(invitationsTable)
    .where(and(eq(invitationsTable.id, id), eq(invitationsTable.organizationId, organizationId)));
  return rows.at(0);
};

interface FindInvitationForUserOpts extends FindPendingInvitationOpts {
  userId: string;
}

/** Id path: a pending invitation bound to this user; a draft one waits for its publish, a declined one is answered. */
export const findPendingInvitationForUser = (ctx: DbContext, { userId, ...opts }: FindInvitationForUserOpts) =>
  findPendingInvitation(ctx, opts, eq(invitationsTable.userId, userId));

/**
 * Every invitation collect goes through this: a row bound to another user is never re-bound (GHSA-fmh4-wcc4-5jm3),
 * and a declined one is never revived.
 */
const collectableBy = (userId: string) =>
  and(ne(invitationsTable.status, 'declined'), or(isNull(invitationsTable.userId), eq(invitationsTable.userId, userId)));

/** Token path: a pending invitation this user may collect. */
export const findCollectableInvitation = (ctx: DbContext, { userId, ...opts }: FindInvitationForUserOpts) =>
  findPendingInvitation(ctx, opts, collectableBy(userId));

/** Collects the invitations the user may collect and returns their ids; each keeps its sender. */
export const collectInvitations = async (ctx: DbContext, { ids, userId }: { ids: string[]; userId: UserId }) => {
  if (!ids.length) return [];
  const bound = await writeTransaction(ctx, (txCtx) =>
    txCtx.var.db
      .update(invitationsTable)
      .set({ userId })
      .where(and(inArray(invitationsTable.id, ids), collectableBy(userId)))
      .returning({ id: invitationsTable.id }),
  );
  return bound.map((row) => row.id);
};

/**
 * Collects the unbound, collectable invitations addressed to `email` for the user, each keeping its sender.
 * The caller must have proven that inbox; one already bound to the user is left out, and its link flow keeps its token.
 */
export const collectInvitationsByEmail = async (ctx: DbContext, { email, userId }: { email: string; userId: UserId }) => {
  const bound = await writeTransaction(ctx, (txCtx) =>
    txCtx.var.db
      .update(invitationsTable)
      .set({ userId })
      .where(and(eq(invitationsTable.email, email), isNull(invitationsTable.userId), collectableBy(userId)))
      .returning({ id: invitationsTable.id }),
  );
  return bound.map((row) => row.id);
};

interface FindInvitationsPageOpts extends OrderBy<typeof invitationListQuerySchema> {
  organizationId: string;
  channelId: string;
  offset: number;
  limit: number;
}

/** A channel's draft and pending invitations; a row names the invited address, never an account that may hold it. */
export const findInvitationsPage = async (ctx: DbContext, opts: FindInvitationsPageOpts) => {
  const { db } = ctx.var;
  const { organizationId, channelId, field, direction, offset, limit } = opts;

  const table = invitationsTable;
  const orderBy = getOrderColumns({ field, direction, columns: { createdAt: table.createdAt }, tieBreaker: table.id });

  const where = and(eq(table.channelId, channelId), eq(table.organizationId, organizationId), ne(table.status, 'declined'));

  const itemsQuery = db
    .select(pick(table, ['id', 'role', 'email', 'status', 'createdAt', 'emailedAt', 'createdBy']))
    .from(table)
    .where(where)
    .orderBy(...orderBy)
    .limit(limit)
    .offset(offset);

  return resolveListTotal(itemsQuery, exactTotal(db.select({ total: count() }).from(table).where(where)), { limit, offset });
};

interface ReissueInvitationsOpts {
  /** Each with the role the caller read it at. */
  invitations: { id: string; role: EntityRole }[];
  /** The role and status a fresh invite by `by` would give: `draft` while the channel is a draft and the role waits for its publish. */
  role: EntityRole;
  status: 'draft' | 'pending';
  by: UserId;
}

/**
 * Gives open invitations the role, status and sender of a new invite to their addresses; a sent link keeps working.
 * @throws AppError 409 `write_conflict` when one is gone, declined or holds another role than read: nothing is written.
 */
export const reissueInvitations = async (ctx: DbContext, { invitations, role, status, by }: ReissueInvitationsOpts) => {
  if (!invitations.length) return;
  const at = getIsoDate();
  const named = or(...invitations.map((invitation) => and(eq(invitationsTable.id, invitation.id), eq(invitationsTable.role, invitation.role))));
  await writeTransaction(ctx, async (txCtx) => {
    const reissued = await txCtx.var.db
      .update(invitationsTable)
      .set({ role, ...statusValues(status, at), ...updateStamps(by, at) })
      .where(and(named, ne(invitationsTable.status, 'declined')))
      .returning({ id: invitationsTable.id });
    if (reissued.length < invitations.length) throw new AppError(409, 'write_conflict', 'warn', { meta: { resource: 'invitation' } });
  });
};

/**
 * Deletes invitations by id, their tokens with them; given `checkedRole`, only while each still holds it.
 * @throws AppError 409 `write_conflict` when, given `checkedRole`, one went or holds another: nothing is deleted.
 */
export const deleteInvitations = async (ctx: DbContext, { ids, checkedRole }: { ids: string[]; checkedRole?: EntityRole }) => {
  if (!ids.length) return;
  await writeTransaction(ctx, async (txCtx) => {
    const deleted = await txCtx.var.db
      .delete(invitationsTable)
      .where(and(inArray(invitationsTable.id, ids), checkedRole === undefined ? undefined : eq(invitationsTable.role, checkedRole)))
      .returning({ id: invitationsTable.id });
    if (checkedRole !== undefined && deleted.length < ids.length)
      throw new AppError(409, 'write_conflict', 'warn', { meta: { resource: 'invitation' } });
  });
};

/** Deletes the removed members' open invitations in the channel they left and below it: none lets them back in. */
export const deleteOpenInvitationsOfRemoved = async (
  ctx: DbContext,
  { removed }: { removed: { userId: string; channelType: ChannelEntityType; channelId: string }[] },
) => {
  if (!removed.length) return;
  const columns = getColumns(invitationsTable);
  const boundBelow = removed.map(({ userId, channelType, channelId }) =>
    and(eq(invitationsTable.userId, userId), eq(columns[appConfig.entityIdColumnKeys[channelType]], channelId)),
  );
  await ctx.var.db.delete(invitationsTable).where(and(ne(invitationsTable.status, 'declined'), or(...boundBelow)));
};

/** Deletes invitations judged lapsed, each only while its `updatedAt` is unchanged: a resent one stays. */
export const deleteLapsedInvitations = async (ctx: DbContext, { invitations }: { invitations: Pick<InvitationModel, 'id' | 'updatedAt'>[] }) => {
  if (!invitations.length) return;
  const asJudged = invitations.map(({ id, updatedAt }) =>
    and(eq(invitationsTable.id, id), updatedAt === null ? isNull(invitationsTable.updatedAt) : eq(invitationsTable.updatedAt, updatedAt)),
  );
  await writeTransaction(ctx, (txCtx) => txCtx.var.db.delete(invitationsTable).where(or(...asJudged)));
};

/** Declines a pending invitation as its invitee. */
export const declineInvitation = async (ctx: DbContext, { id, userId }: { id: string; userId: UserId }) => {
  const at = getIsoDate();
  await writeTransaction(ctx, (txCtx) =>
    txCtx.var.db
      .update(invitationsTable)
      .set({ ...statusValues('declined', at), declinedAt: at, ...updateStamps(userId, at) })
      .where(and(eq(invitationsTable.id, id), eq(invitationsTable.status, 'pending'))),
  );
};

/** The user's pending invitations in serving tenants, with each channel's row: no answer carries that row whole. */
export const findPendingInvitationsByUser = async (ctx: DbContext, { userId }: { userId: string }) => {
  const results = await Promise.all(
    appConfig.channelEntityTypes.map(async (channelType) => {
      const channelTable = getEntityTable(channelType);
      const isOrganization = channelType === 'organization';

      const query = ctx.var.db
        .select({ channel: channelTable, invitation: invitationsTable, organizationName: organizationsTable.name })
        .from(invitationsTable)
        .innerJoin(channelTable, eq(channelTable.id, invitationsTable.channelId))
        .$dynamic();
      // An organization invitation's channel table is the organizations table already.
      const joined = isOrganization ? query : query.innerJoin(organizationsTable, eq(organizationsTable.id, invitationsTable.organizationId));

      const rows = await joined.where(
        and(
          eq(invitationsTable.channelType, channelType),
          eq(invitationsTable.userId, userId),
          eq(invitationsTable.status, 'pending'),
          servingTenantWhere(invitationsTable.tenantId),
        ),
      );
      return rows.map((row) => ({ ...row, organizationName: isOrganization ? null : row.organizationName }));
    }),
  );

  return results.flat();
};
