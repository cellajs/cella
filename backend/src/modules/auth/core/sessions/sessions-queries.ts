import { type AnyColumn, and, desc, eq, gt, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { DbContext } from '#/core/context';
import type { ActorId } from '#/db/utils/ids';
import { actorsTable } from '#/modules/actors/actors-db';
import {
  type InsertSessionModel,
  type SessionKind,
  type SessionRevocationReason,
  servedSessionColumns,
  sessionFactColumns,
  sessionsTable,
} from '#/modules/auth/core/sessions/sessions-db';
import { countingFactorMethods } from '#/modules/auth/core/step-up/helpers/step-up';
import type { StepUpProof } from '#/modules/auth/core/strategies';
import { heldFactorsSql } from '#/modules/auth/flows/mfa/mfa-queries';
import { connectionsTable } from '#/modules/connections/connections-db';
import { systemRolesTable } from '#/modules/system/system-roles-db';
import { emailsTable } from '#/modules/user/emails-db';
import { userSelect } from '#/modules/user/helpers/select';
import { usersTable } from '#/modules/user/user-db';
import { getIsoDate } from '#/utils/iso-date';
import { pick } from '#/utils/pick';

/** A session neither revoked nor expired at `now`, an ISO timestamp. */
export const liveSessionWhere = (now: string) => and(isNull(sessionsTable.revokedAt), gt(sessionsTable.expiresAt, now));

interface FindLiveSessionsHeldByUserOpts {
  userId: string;
  /** True: embedded sessions only; false: ordinary sessions only. */
  embedded: boolean;
  /** Only the sessions of this browser. */
  deviceIdHash?: string;
  /** Skip this many of the newest. */
  offset?: number;
}

/** The user's live embedded or ordinary sessions, newest first. */
export const findLiveSessionsHeldByUser = async (ctx: DbContext, { userId, embedded, deviceIdHash, offset = 0 }: FindLiveSessionsHeldByUserOpts) =>
  ctx.var.db
    .select({ id: sessionsTable.id })
    .from(sessionsTable)
    .where(
      and(
        eq(sessionsTable.userId, userId),
        liveSessionWhere(getIsoDate()),
        embedded ? isNotNull(sessionsTable.browserKeyHash) : isNull(sessionsTable.browserKeyHash),
        deviceIdHash ? eq(sessionsTable.deviceIdHash, deviceIdHash) : undefined,
      ),
    )
    .orderBy(desc(sessionsTable.createdAt))
    .offset(offset);

/** The user's sessions newest first, secret stripped, expired and revoked ones included. */
export const findUserSessions = async (ctx: DbContext, { userId }: { userId: string }) =>
  ctx.var.db.select(servedSessionColumns).from(sessionsTable).where(eq(sessionsTable.userId, userId)).orderBy(desc(sessionsTable.createdAt));

interface FindSessionBySecretOpts {
  /** The hash of the session token, the only form the database stores. */
  secretHash: string;
}

/** The session a token's hash names, also when revoked or expired, with its user; undefined for an unknown hash. */
export const findSessionBySecret = async (ctx: DbContext, { secretHash }: FindSessionBySecretOpts) => {
  const [result] = await ctx.var.db
    .select({
      session: sessionFactColumns,
      browserKeyHash: sessionsTable.browserKeyHash,
      revokedAt: sessionsTable.revokedAt,
      user: userSelect,
      systemRole: systemRolesTable.role,
      bindingsVersion: actorsTable.bindingsVersion,
      connectionTenantId: connectionsTable.tenantId,
      connectionStatus: connectionsTable.status,
    })
    .from(sessionsTable)
    .innerJoin(usersTable, eq(sessionsTable.userId, usersTable.id))
    .innerJoin(actorsTable, eq(actorsTable.id, usersTable.id))
    .leftJoin(systemRolesTable, eq(systemRolesTable.userId, usersTable.id))
    .leftJoin(connectionsTable, eq(connectionsTable.id, sessionsTable.connectionId))
    .where(eq(sessionsTable.secretHash, secretHash))
    .limit(1);
  return result;
};

/** What decides whether these sessions still back a stream and which memberships they admit. */
export const findSessionStates = async (ctx: DbContext, { ids }: { ids: string[] }) =>
  ctx.var.db
    .select({
      ...pick(sessionsTable, ['id', 'userId', 'revokedAt', 'revocationReason', 'expiresAt', 'authStrategy', 'connectionId']),
      connectionTenantId: connectionsTable.tenantId,
      connectionStatus: connectionsTable.status,
    })
    .from(sessionsTable)
    .leftJoin(connectionsTable, eq(connectionsTable.id, sessionsTable.connectionId))
    .where(inArray(sessionsTable.id, ids));

/** The session while it is live; undefined otherwise. */
export const findLiveSession = async (ctx: DbContext, { id }: { id: string }) => {
  const [live] = await ctx.var.db
    .select({ id: sessionsTable.id })
    .from(sessionsTable)
    .where(and(eq(sessionsTable.id, id), liveSessionWhere(getIsoDate())))
    .limit(1);
  return live;
};

/** Stores a session; its `secretHash` is the hash of the session token, never the token. */
export const insertSession = async (ctx: DbContext, { values }: { values: InsertSessionModel }) => {
  await ctx.var.db.insert(sessionsTable).values(values);
};

interface UpdateSessionsRevokedOpts {
  match: { userId: string; ids?: string[]; kind?: SessionKind } | { connectionId: string };
  revokedBy: ActorId | null;
  revocationReason: SessionRevocationReason;
}

/**
 * Stamps the matched live sessions as revoked now; a session already revoked or expired keeps its state.
 * @returns The stamped sessions, secret stripped.
 */
export const updateSessionsRevoked = async (ctx: DbContext, { match, revokedBy, revocationReason }: UpdateSessionsRevokedOpts) => {
  const matched =
    'connectionId' in match
      ? eq(sessionsTable.connectionId, match.connectionId)
      : and(
          eq(sessionsTable.userId, match.userId),
          match.ids ? inArray(sessionsTable.id, match.ids) : undefined,
          match.kind ? eq(sessionsTable.kind, match.kind) : undefined,
        );

  const now = getIsoDate();
  return ctx.var.db
    .update(sessionsTable)
    .set({ revokedAt: now, revokedBy, revocationReason })
    .where(and(liveSessionWhere(now), matched))
    .returning(servedSessionColumns);
};

interface GetStepUpFactsOpts {
  sessionId: string;
  userId: string;
  /** Start of the step-up window, an ISO timestamp. */
  since: string;
  /** The hash of the step-up cookie the request presents; undefined without one. */
  presentedSecret?: string;
}

/**
 * What a session's step-up state is decided from; undefined when the session row is gone.
 * A stamp counts only with its step-up cookie: a session cookie copied before the proof stays unproven.
 */
export const findStepUpFacts = async (ctx: DbContext, { sessionId, userId, since, presentedSecret }: GetStepUpFactsOpts) => {
  // A select field renders a column without its table: `sessions.user_id` here would read the subquery's `user_id`.
  const held = heldFactorsSql(userId);
  const stampHeld = presentedSecret ? eq(sessionsTable.steppedUpSecretHash, presentedSecret) : sql`false`;
  const [row] = await ctx.var.db
    .select({
      stampedVia: sql<StepUpProof | null>`case when ${sessionsTable.steppedUpAt} > ${since} and ${stampHeld} then ${sessionsTable.steppedUpVia} end`,
      steppedUpAt: sessionsTable.steppedUpAt,
      signedInRecently: sql<boolean>`${sessionsTable.createdAt} > ${since}`,
      createdAt: sessionsTable.createdAt,
      hasPasskey: held.passkey,
      hasTotp: held.totp,
      mfaRequired: sql<boolean>`exists (select 1 from ${usersTable} where ${usersTable.id} = ${userId} and ${usersTable.mfaRequired})`,
      hasProvenEmail: sql<boolean>`exists (select 1 from ${emailsTable} where ${emailsTable.userId} = ${userId})`,
      hasSystemRole: sql<boolean>`exists (select 1 from ${systemRolesTable} where ${systemRolesTable.userId} = ${userId} and ${systemRolesTable.role} = 'admin')`,
    })
    .from(sessionsTable)
    .where(eq(sessionsTable.id, sessionId));
  return row;
};

interface UpdateSessionSteppedUpOpts {
  id: string;
  userId: string;
  via: StepUpProof;
  /** The hash of the step-up cookie the stamp goes out with. */
  secretHash: string;
}

/** Stamps the user's live session as stepped up now; undefined when the session ended or belongs to another user. */
export const updateSessionSteppedUp = async (ctx: DbContext, { id, userId, via, secretHash }: UpdateSessionSteppedUpOpts) => {
  const now = getIsoDate();
  const [stamped] = await ctx.var.db
    .update(sessionsTable)
    .set({ steppedUpAt: now, steppedUpVia: via, steppedUpSecretHash: secretHash })
    .where(and(eq(sessionsTable.id, id), eq(sessionsTable.userId, userId), liveSessionWhere(now)))
    .returning({ id: sessionsTable.id });
  return stamped;
};

/**
 * The account-level half of system power: the `admin` system role, on an account holding a factor the app has on.
 * `userGuard` reads the same through `readStepUp` and adds the request-level half: an allowed address and, on a write,
 * a factor step-up.
 */
export const systemPowerWhere = (userId: string | AnyColumn) => {
  const held = heldFactorsSql(userId);
  const factorHeld = or(...countingFactorMethods().map((method) => held[method])) ?? sql`false`;
  return sql`(exists (select 1 from ${systemRolesTable} where ${systemRolesTable.userId} = ${userId} and ${systemRolesTable.role} = 'admin') and ${factorHeld})`;
};

/** Which of these users hold account-level system power. */
export const findSystemPowerHolders = (ctx: DbContext, { userIds }: { userIds: string[] }) =>
  ctx.var.db
    .select({ userId: usersTable.id })
    .from(usersTable)
    .where(and(inArray(usersTable.id, userIds), systemPowerWhere(usersTable.id)));
