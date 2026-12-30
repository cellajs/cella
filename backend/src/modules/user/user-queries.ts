// review:unreviewed

import { and, desc, eq, exists, inArray, lt, ne, not, notExists, or, type SQL, sql } from 'drizzle-orm';
import type { UserFlags } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import type { DbContext } from '#/core/context';
import { executeNamed } from '#/db/prepared';
import { cappedTotal, resolveListTotal } from '#/db/utils/list-total';
import { updateStamps } from '#/db/utils/stamps';
import { writeTransaction } from '#/db/write-transaction';
import { actorsTable } from '#/modules/actors/actors-db';
import { deleteActorsByIds, insertActors } from '#/modules/actors/actors-queries';
import { invitationsTable } from '#/modules/memberships/invitations-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { type SystemRoleModel, systemRolesTable } from '#/modules/system/system-roles-db';
import { type EmailProof, emailsTable } from '#/modules/user/emails-db';
import { hasProvenEmail, lastSeenOrder, memberSelect, servedUserSelect, userActorJoin, userSelect } from '#/modules/user/helpers/select';
import { identitiesTable } from '#/modules/user/identities-db';
import { type InsertUserModel, type UserModel, usersTable } from '#/modules/user/user-db';
import type { userListQuerySchema } from '#/modules/user/user-schema';
import { rolesAdministeringNothing } from '#/permissions/federation-roles';
import { type PeopleReader, readableUsersWhere } from '#/permissions/readable-people';
import type { OrderBy } from '#/schemas/common-schemas';
import { getIsoDate } from '#/utils/iso-date';
import type { MergePatch } from '#/utils/merge-patch';
import { getOrderColumns } from '#/utils/order-column';
import { searchWhere } from '#/utils/text-search-where';

const sharesOrgFilter = (ctx: DbContext, organizationIds: string[]) =>
  exists(
    ctx.var.db
      .select({ id: membershipsTable.id })
      .from(membershipsTable)
      .where(and(eq(membershipsTable.userId, usersTable.id), inArray(membershipsTable.organizationId, organizationIds))),
  );

/** The user with the actor times of its `actors` row; undefined when no user has `id`. */
export async function findUserById(ctx: DbContext, { id }: { id: string }) {
  const rows = await ctx.var.db.select(userSelect).from(usersTable).innerJoin(actorsTable, userActorJoin).where(eq(usersTable.id, id)).limit(1);
  return rows.at(0);
}

/** The user as served in `User`: `email` is a proven address or null; undefined when no user has `id`. */
export async function findServedUserById(ctx: DbContext, { id }: { id: string }) {
  const query = ctx.var.db.select(servedUserSelect).from(usersTable).innerJoin(actorsTable, userActorJoin).where(eq(usersTable.id, id)).limit(1);
  const rows = await executeNamed(query);
  return rows.at(0);
}

/** Matches proven addresses only: every `emailsTable` row is a proven, unique address. */
export async function findUserByEmail(ctx: DbContext, { email }: { email: string }) {
  const rows = await ctx.var.db
    .select(userSelect)
    .from(usersTable)
    .innerJoin(actorsTable, userActorJoin)
    .innerJoin(emailsTable, eq(usersTable.id, emailsTable.userId))
    .where(eq(emailsTable.email, email))
    .limit(1);
  return rows.at(0);
}

interface FindMemberUserOpts {
  /** An id, or a slug when `bySlug`. */
  identifier: string;
  bySlug?: boolean;
  reader: PeopleReader;
}

/** A user as members see them; undefined when none matches, which includes a user `reader` does not see. */
export async function findMemberUser(ctx: DbContext, { identifier, bySlug = false, reader }: FindMemberUserOpts) {
  const filters = [bySlug ? eq(usersTable.slug, identifier) : eq(usersTable.id, identifier), readableUsersWhere(ctx, reader)];
  const rows = await ctx.var.db
    .select(memberSelect)
    .from(usersTable)
    .innerJoin(actorsTable, userActorJoin)
    .where(and(...filters))
    .limit(1);
  return rows.at(0);
}

interface FindUsersPageOpts extends OrderBy<typeof userListQuerySchema> {
  /** Searches name and email. */
  q?: string;
  role?: SystemRoleModel['role'];
  reader: PeopleReader;
  /** A system admin reading as a member: marks whom it shares an organization with, listed first with `first`. */
  sharing?: { member: Exclude<PeopleReader, 'everyone'>; first: boolean };
  provenOnly?: boolean;
  limit: number;
  offset: number;
}

/** A page of users as members see them, each with its system role (null without one), and the total. */
export async function findUsersPage(ctx: DbContext, opts: FindUsersPageOpts) {
  const { db } = ctx.var;
  const { q, role, reader, sharing, provenOnly = false, field, direction, limit, offset } = opts;

  const filters: (SQL | undefined)[] = [readableUsersWhere(ctx, reader)];
  if (provenOnly) filters.push(hasProvenEmail(usersTable.id));
  if (role) filters.push(eq(systemRolesTable.role, role));
  const search = searchWhere([usersTable.name, usersTable.email], q);
  if (search) filters.push(search);

  const where = and(...filters);
  const systemRoleJoin = eq(usersTable.id, systemRolesTable.userId);

  const orderBy = getOrderColumns({
    field,
    direction,
    columns: {
      id: usersTable.id,
      name: usersTable.name,
      email: usersTable.email,
      createdAt: usersTable.createdAt,
      lastSeenAt: lastSeenOrder,
      role: systemRolesTable.role,
    },
    tieBreaker: usersTable.id,
  });
  // Without `sharing` the reader lists only people it shares an organization with
  const shares = sql<boolean>`${(sharing && readableUsersWhere(ctx, sharing.member)) ?? sql`true`}`;

  const itemsQuery = db
    .select({
      ...memberSelect,
      givenName: usersTable.givenName,
      familyName: usersTable.familyName,
      role: systemRolesTable.role,
      sharesOrganization: shares,
    })
    .from(usersTable)
    .innerJoin(actorsTable, userActorJoin)
    .leftJoin(systemRolesTable, systemRoleJoin)
    .where(where)
    .orderBy(...(sharing?.first ? [desc(shares)] : []), ...orderBy)
    .limit(limit)
    .offset(offset);

  const rows = db
    .select({ id: usersTable.id })
    .from(usersTable)
    .innerJoin(actorsTable, userActorJoin)
    .leftJoin(systemRolesTable, systemRoleJoin)
    .where(where);
  return resolveListTotal(itemsQuery, cappedTotal(db, rows), { limit, offset });
}

interface UserIdsOpts {
  ids: string[];
}

/** Full user rows by id. */
export const findUserModelsByIds = async (ctx: DbContext, { ids }: UserIdsOpts) =>
  ctx.var.db.select().from(usersTable).where(inArray(usersTable.id, ids));

/** The ids among `ids` that name a user. */
export const findExistingUserIds = async (ctx: DbContext, { ids }: UserIdsOpts) =>
  ctx.var.db.select({ id: usersTable.id }).from(usersTable).where(inArray(usersTable.id, ids));

/** Locks the user's row until the transaction ends; the factor rules read `mfaRequired` under that lock. */
export async function findUserForUpdate(ctx: DbContext, { id }: { id: string }) {
  const rows = await ctx.var.db
    .select({ id: usersTable.id, mfaRequired: usersTable.mfaRequired })
    .from(usersTable)
    .where(eq(usersTable.id, id))
    .for('update');
  return rows.at(0);
}

interface InsertUsersOpts {
  users: InsertUserModel[];
  /** Skips users that already exist; a skipped user leaves no actor behind. */
  onConflictDoNothing?: boolean;
}

/** The only way to insert users: after their `actors` rows in one transaction, which a failed insert rolls back. */
export async function insertUsers(ctx: DbContext, { users, onConflictDoNothing = false }: InsertUsersOpts): Promise<UserModel[]> {
  if (users.length === 0) return [];
  const withIds = users.map((user) => ({ ...user, id: user.id ?? generateId() }));

  return writeTransaction(ctx, async (txCtx) => {
    const ids = withIds.map(({ id }) => id);
    const actorIds = await insertActors(txCtx, { ids, kind: 'user', onConflictDoNothing });
    const userInsert = txCtx.var.db.insert(usersTable).values(withIds).returning();
    const inserted = onConflictDoNothing ? await userInsert.onConflictDoNothing() : await userInsert;

    // Only actors this call created and whose user row was skipped; an id that already existed keeps its user.
    if (onConflictDoNothing && inserted.length < withIds.length) {
      const insertedIds = new Set(inserted.map((user) => user.id));
      await deleteActorsByIds(txCtx, { ids: actorIds.filter((id) => !insertedIds.has(id)) });
    }
    return inserted;
  });
}

interface UpdateUserOpts {
  id: string;
  values: Partial<Omit<InsertUserModel, 'userFlags'>> & { userFlags?: MergePatch<UserFlags> };
  /** The state the write expects: a user outside it is left as it is. */
  where?: SQL;
}

/**
 * Writes `values` to one user; `userFlags` is an RFC 7396 merge patch, applied by `||` because flags are flat booleans.
 * @returns The updated row, undefined when no user has `id` or the user is outside `where`.
 */
export async function updateUser(ctx: DbContext, { id, values, where }: UpdateUserOpts) {
  const { userFlags, ...rest } = values;
  const rows = await writeTransaction(ctx, (txCtx) =>
    txCtx.var.db
      .update(usersTable)
      .set({ ...rest, ...(userFlags && { userFlags: sql`jsonb_strip_nulls(${usersTable.userFlags} || ${JSON.stringify(userFlags)}::jsonb)` }) })
      .where(and(eq(usersTable.id, id), where))
      .returning(),
  );
  return rows.at(0);
}

interface FindMfaRequiredOpts {
  userId: string;
  /** Limits the read to a user who is a member of one of these organizations; `any` reads the user wherever they are. */
  memberOfAny: string[] | 'any';
}

/** A user's MFA switch; undefined when no user matches, which includes a user outside `memberOfAny`. */
export async function findMfaRequired(ctx: DbContext, { userId, memberOfAny }: FindMfaRequiredOpts) {
  const filters: SQL[] = [eq(usersTable.id, userId)];
  if (memberOfAny !== 'any') filters.push(sharesOrgFilter(ctx, memberOfAny));
  const rows = await ctx.var.db
    .select({ mfaRequired: usersTable.mfaRequired })
    .from(usersTable)
    .where(and(...filters))
    .limit(1);
  return rows.at(0)?.mfaRequired;
}

/** Sets the user's MFA switch as their own write; the caller ends the sessions that turning it on replaces. */
export const updateUserMfa = async (ctx: DbContext, { id, mfaRequired }: { id: string; mfaRequired: boolean }) =>
  updateUser(ctx, { id, values: { mfaRequired, ...updateStamps(id) } });

/** The time of the user's last sign-in, null for a user who never signed in; undefined when no actor row exists. */
export async function findLastSignInAt(ctx: DbContext, { userId }: { userId: string }) {
  const rows = await ctx.var.db.select({ lastSignInAt: actorsTable.lastSignInAt }).from(actorsTable).where(eq(actorsTable.id, userId));
  return rows.at(0)?.lastSignInAt;
}

/** Stamps the sign-in on the user's `actors` row, outside the CDC publication that carries `users`. */
export async function updateLastSignInAt(ctx: DbContext, { userId, lastSignInAt }: { userId: string; lastSignInAt: string }) {
  await ctx.var.db.update(actorsTable).set({ lastSignInAt }).where(eq(actorsTable.id, userId));
}

/** Whether the account holds a proven address; false for an anonymous account. */
export async function isProvenAccount(ctx: DbContext, { userId }: { userId: string }) {
  const [row] = await ctx.var.db
    .select({ proven: hasProvenEmail(usersTable.id) })
    .from(usersTable)
    .where(eq(usersTable.id, userId));
  return row?.proven === true;
}

export interface EmailProofOpts {
  userId: string;
  email: string;
  via: EmailProof;
}

const provenEmailRow = ({ userId, email, via }: EmailProofOpts, now: string) => ({
  email,
  userId,
  provenAt: now,
  lastProvenVia: via,
  lastProvenAt: now,
});

/** Stores an address as proven now; fails on the unique constraint when any account holds the address. */
export async function insertEmail(ctx: DbContext, opts: EmailProofOpts) {
  await ctx.var.db.insert(emailsTable).values(provenEmailRow(opts, getIsoDate()));
}

const proofStamps = (via: EmailProof, now: string) => ({
  provenAt: sql<string>`coalesce(${emailsTable.provenAt}, ${now})`,
  lastProvenVia: via,
  lastProvenAt: now,
});

/** Stamps a proof on the user's own row for the address; undefined when the user has no row for it. */
export async function updateEmailProof(ctx: DbContext, { userId, email, via }: EmailProofOpts) {
  const rows = await ctx.var.db
    .update(emailsTable)
    .set(proofStamps(via, getIsoDate()))
    .where(and(eq(emailsTable.email, email), eq(emailsTable.userId, userId)))
    .returning({ id: emailsTable.id });
  return rows.at(0);
}

/** Inserts a proven address or stamps the user's own row for it; undefined when another account holds the address. */
export async function upsertProvenEmail(ctx: DbContext, opts: EmailProofOpts) {
  const now = getIsoDate();
  const rows = await ctx.var.db
    .insert(emailsTable)
    .values(provenEmailRow(opts, now))
    .onConflictDoUpdate({ target: emailsTable.email, set: proofStamps(opts.via, now), setWhere: eq(emailsTable.userId, opts.userId) })
    .returning({ id: emailsTable.id });
  return rows.at(0);
}

interface SecondaryEmailsOpts {
  userId: string;
  /** The account's primary address, which stays. */
  primary: string;
}

const secondaryEmailsWhere = ({ userId, primary }: SecondaryEmailsOpts) => and(eq(emailsTable.userId, userId), ne(emailsTable.email, primary));

/** The account's proven addresses besides its primary, oldest first. */
export const findSecondaryEmails = async (ctx: DbContext, opts: SecondaryEmailsOpts) =>
  ctx.var.db
    .select({ id: emailsTable.id, email: emailsTable.email, provenAt: emailsTable.provenAt })
    .from(emailsTable)
    .where(secondaryEmailsWhere(opts))
    .orderBy(emailsTable.provenAt);

/** Removes proven addresses besides the primary: the one with `id`, or every one; returns the removed addresses. */
export async function deleteSecondaryEmails(ctx: DbContext, { id, ...opts }: SecondaryEmailsOpts & { id?: string }) {
  const rows = await ctx.var.db
    .delete(emailsTable)
    .where(and(secondaryEmailsWhere(opts), id ? eq(emailsTable.id, id) : undefined))
    .returning({ email: emailsTable.email });
  return rows.map(({ email }) => email);
}

const hasNoMembership = sql`NOT EXISTS (SELECT 1 FROM ${membershipsTable} WHERE ${membershipsTable.userId} = ${usersTable.id})`;

/** The ids among `ids` of anonymous accounts left with no proven address and no membership. */
export async function findOrphanedAnonymousUserIds(ctx: DbContext, { ids }: UserIdsOpts): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await ctx.var.db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(and(inArray(usersTable.id, ids), sql`NOT ${hasProvenEmail(usersTable.id)}`, hasNoMembership));
  return rows.map(({ id }) => id);
}

/** When each kind of account counts as inactive: its holder was last seen before the moment. */
export interface InactiveSince {
  /** An account without a membership. */
  account: string;
  /** An account that signs in only through LTI, with or without memberships. */
  ltiAccount: string;
}

/**
 * Accounts with no invitation and no system role whose holder was last seen before `since`: the last of the actor's
 * last request, its last sign-in and the account's creation. They hold no membership, or sign in only through LTI with
 * memberships that administer nothing.
 */
function inactiveAccountWhere({ var: { db } }: DbContext, since: InactiveSince) {
  const lastSeenAt = sql`greatest(${actorsTable.lastSeenAt}, ${actorsTable.lastSignInAt}, ${usersTable.createdAt})`;
  return and(
    or(
      and(lt(lastSeenAt, since.account), hasNoMembership),
      and(lt(lastSeenAt, since.ltiAccount), signsInThroughLtiAloneWhere(db), administersNothingWhere(db)),
    ),
    notExists(db.select({ id: invitationsTable.id }).from(invitationsTable).where(eq(invitationsTable.userId, usersTable.id))),
    notExists(db.select({ id: systemRolesTable.id }).from(systemRolesTable).where(eq(systemRolesTable.userId, usersTable.id))),
  );
}

/** Accounts whose one way in is a platform's launch: an `lti` identity, no other identity and no proven address, which a passkey requires. */
function signsInThroughLtiAloneWhere(db: DbContext['var']['db']) {
  const identityWhere = (kind: SQL) =>
    db
      .select({ id: identitiesTable.id })
      .from(identitiesTable)
      .where(and(eq(identitiesTable.userId, usersTable.id), kind));
  return and(
    exists(identityWhere(eq(identitiesTable.kind, 'lti'))),
    notExists(identityWhere(ne(identitiesTable.kind, 'lti'))),
    not(hasProvenEmail(usersTable.id)),
  );
}

/** Accounts without a membership whose role administers something; a role dropped from the config counts as one that does. */
function administersNothingWhere(db: DbContext['var']['db']) {
  const administersNone = or(
    ...rolesAdministeringNothing().map(({ channelType, roles }) =>
      and(eq(membershipsTable.channelType, channelType), inArray(membershipsTable.role, roles)),
    ),
  );
  return notExists(
    db
      .select({ id: membershipsTable.id })
      .from(membershipsTable)
      .where(and(eq(membershipsTable.userId, usersTable.id), administersNone && not(administersNone))),
  );
}

/** Up to `limit` inactive accounts (`inactiveAccountWhere`), read without a lock. */
export async function findInactiveAccountIds(ctx: DbContext, { since, limit }: { since: InactiveSince; limit: number }): Promise<string[]> {
  const rows = await ctx.var.db
    .select({ id: usersTable.id })
    .from(usersTable)
    .innerJoin(actorsTable, userActorJoin)
    .where(inactiveAccountWhere(ctx, since))
    .limit(limit);
  return rows.map(({ id }) => id);
}

/**
 * Locks the user rows of `ids` until the transaction ends, then returns those still inactive.
 * An account that signed in or joined since the unlocked read is left out; a sign-in or a join after the lock waits for the delete.
 */
export async function lockInactiveAccountIds(txCtx: DbContext, { since, ids }: { since: InactiveSince; ids: string[] }): Promise<string[]> {
  const { db } = txCtx.var;
  await db.select({ id: usersTable.id }).from(usersTable).where(inArray(usersTable.id, ids)).orderBy(usersTable.id).for('update');
  const rows = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .innerJoin(actorsTable, userActorJoin)
    .where(and(inArray(usersTable.id, ids), inactiveAccountWhere(txCtx, since)));
  return rows.map(({ id }) => id);
}

/** Deletes the user rows; `deleteAccounts` clears what else an account holds. */
export async function deleteUsersByIds(ctx: DbContext, { ids }: UserIdsOpts) {
  return writeTransaction(ctx, (txCtx) => txCtx.var.db.delete(usersTable).where(inArray(usersTable.id, ids)));
}
