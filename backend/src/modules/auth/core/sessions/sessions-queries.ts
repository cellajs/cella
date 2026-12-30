// review:unreviewed

import { and, desc, eq, getColumns, gt, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import type { DbContext } from '#/core/context';
import { executeNamed } from '#/db/prepared';
import type { ActorId } from '#/db/utils/ids';
import { actorsTable } from '#/modules/actors/actors-db';
import type { StepUpProof } from '#/modules/auth/core/auth-methods';
import {
  type InsertSessionModel,
  type SessionKind,
  type SessionModel,
  type SessionRevocationReason,
  sessionFactColumns,
  sessionsTable,
} from '#/modules/auth/core/sessions/sessions-db';
import { sessionBaseSchema } from '#/modules/auth/core/sessions/sessions-schema';
import { heldFactorsSql } from '#/modules/auth/flows/mfa/mfa-queries';
import { type ConnectionModel, connectionsTable } from '#/modules/connections/connections-db';
import { systemRolesTable } from '#/modules/system/system-roles-db';
import { emailsTable } from '#/modules/user/emails-db';
import { userSelect } from '#/modules/user/helpers/select';
import { usersTable } from '#/modules/user/user-db';
import { getIsoDate } from '#/utils/iso-date';
import { pick } from '#/utils/pick';

const servedSessionColumns = pick(getColumns(sessionsTable), sessionBaseSchema.keyof().options);

/** Stores a session; its `secretHash` is the hash of the session token, never the token. */
export async function insertSession(ctx: DbContext, { values }: { values: InsertSessionModel }) {
  await ctx.var.db.insert(sessionsTable).values(values);
}

interface FindSessionBySecretOpts {
  /** The hash of the session token, the only form the database stores. */
  secretHash: string;
}

/** The session a token's hash identifies, also when revoked or expired, with its user; undefined for an unknown hash. */
export async function findSessionBySecret(ctx: DbContext, { secretHash }: FindSessionBySecretOpts) {
  const query = ctx.var.db
    .select({
      session: sessionFactColumns,
      browserKeyHash: sessionsTable.browserKeyHash,
      revokedAt: sessionsTable.revokedAt,
      user: userSelect,
      systemRole: systemRolesTable.role,
      bindingsVersion: actorsTable.bindingsVersion,
      connectionOrganizationId: connectionsTable.organizationId,
      connectionStatus: connectionsTable.status,
    })
    .from(sessionsTable)
    .innerJoin(usersTable, eq(sessionsTable.userId, usersTable.id))
    .innerJoin(actorsTable, eq(actorsTable.id, usersTable.id))
    .leftJoin(systemRolesTable, eq(systemRolesTable.userId, usersTable.id))
    .leftJoin(connectionsTable, eq(connectionsTable.id, sessionsTable.connectionId))
    .where(eq(sessionsTable.secretHash, secretHash))
    .limit(1);
  const rows = await executeNamed(query);
  return rows.at(0);
}

/** A session neither revoked nor expired at `now`, an ISO timestamp. */
export const activeSessionWhere = (now: string) => and(isNull(sessionsTable.revokedAt), gt(sessionsTable.expiresAt, now));

/** The session while it is active; undefined otherwise. */
export async function findActiveSession(ctx: DbContext, { id }: { id: string }) {
  const rows = await ctx.var.db
    .select({ id: sessionsTable.id })
    .from(sessionsTable)
    .where(and(eq(sessionsTable.id, id), activeSessionWhere(getIsoDate())))
    .limit(1);
  return rows.at(0);
}

interface FindActiveSessionsHeldByUserOpts {
  userId: string;
  /** True: embedded sessions only; false: ordinary sessions only. */
  embedded: boolean;
  /** Only the sessions of this browser. */
  deviceIdHash?: string;
  /** Skip this many of the newest. */
  offset?: number;
}

/** The user's active embedded or ordinary sessions, newest first. */
export const findActiveSessionsHeldByUser = async (
  ctx: DbContext,
  { userId, embedded, deviceIdHash, offset = 0 }: FindActiveSessionsHeldByUserOpts,
) =>
  ctx.var.db
    .select({ id: sessionsTable.id })
    .from(sessionsTable)
    .where(
      and(
        eq(sessionsTable.userId, userId),
        activeSessionWhere(getIsoDate()),
        embedded ? isNotNull(sessionsTable.browserKeyHash) : isNull(sessionsTable.browserKeyHash),
        deviceIdHash ? eq(sessionsTable.deviceIdHash, deviceIdHash) : undefined,
      ),
    )
    .orderBy(desc(sessionsTable.createdAt))
    .offset(offset);

/** The user's sessions newest first as a response carries them, expired and revoked ones included. */
export const findUserSessions = async (ctx: DbContext, { userId }: { userId: string }) =>
  ctx.var.db.select(servedSessionColumns).from(sessionsTable).where(eq(sessionsTable.userId, userId)).orderBy(desc(sessionsTable.createdAt));

/** What decides whether a session still backs a stream and which memberships it admits. */
export interface SessionState
  extends Pick<SessionModel, 'id' | 'userId' | 'revokedAt' | 'revocationReason' | 'expiresAt' | 'authMethod' | 'connectionId'> {
  /** Null for a session no connection started, like its status. */
  connectionOrganizationId: ConnectionModel['organizationId'] | null;
  connectionStatus: ConnectionModel['status'] | null;
}

export const findSessionStates = async (ctx: DbContext, { ids }: { ids: string[] }): Promise<SessionState[]> =>
  ctx.var.db
    .select({
      ...pick(sessionsTable, ['id', 'userId', 'revokedAt', 'revocationReason', 'expiresAt', 'authMethod', 'connectionId']),
      connectionOrganizationId: connectionsTable.organizationId,
      connectionStatus: connectionsTable.status,
    })
    .from(sessionsTable)
    .leftJoin(connectionsTable, eq(connectionsTable.id, sessionsTable.connectionId))
    .where(inArray(sessionsTable.id, ids));

interface UpdateSessionsRevokedOpts {
  match: { userId: string; ids?: string[]; kind?: SessionKind; except?: string } | { connectionId: string };
  revokedBy: ActorId | null;
  revocationReason: SessionRevocationReason;
}

/**
 * Stamps the matched active sessions as revoked now; a session already revoked or expired keeps its state.
 * @returns The stamped sessions as a response carries them.
 */
export async function updateSessionsRevoked(ctx: DbContext, { match, revokedBy, revocationReason }: UpdateSessionsRevokedOpts) {
  const matched =
    'connectionId' in match
      ? eq(sessionsTable.connectionId, match.connectionId)
      : and(
          eq(sessionsTable.userId, match.userId),
          match.ids ? inArray(sessionsTable.id, match.ids) : undefined,
          match.kind ? eq(sessionsTable.kind, match.kind) : undefined,
          match.except ? ne(sessionsTable.id, match.except) : undefined,
        );

  const now = getIsoDate();
  return ctx.var.db
    .update(sessionsTable)
    .set({ revokedAt: now, revokedBy, revocationReason })
    .where(and(activeSessionWhere(now), matched))
    .returning(servedSessionColumns);
}

interface FindStepUpFactsOpts {
  sessionId: string;
  userId: string;
  /** Start of the step-up window, an ISO timestamp. */
  since: string;
  /** The hash of the step-up cookie the request presents; undefined without one. */
  stepUpSecretHash?: string;
}

/**
 * What a session's step-up state is decided from; undefined when the session row is gone.
 * A stamp counts only with its step-up cookie: a session cookie copied before the proof stays unproven.
 */
export async function findStepUpFacts(ctx: DbContext, { sessionId, userId, since, stepUpSecretHash }: FindStepUpFactsOpts) {
  // A select field renders a column without its table: `sessions.user_id` here would read the subquery's `user_id`.
  const stampHeld = stepUpSecretHash ? eq(sessionsTable.steppedUpSecretHash, stepUpSecretHash) : sql`false`;
  const rows = await ctx.var.db
    .select({
      stampedVia: sql<StepUpProof | null>`case when ${sessionsTable.steppedUpAt} > ${since} and ${stampHeld} then ${sessionsTable.steppedUpVia} end`,
      steppedUpVia: sessionsTable.steppedUpVia,
      steppedUpAt: sessionsTable.steppedUpAt,
      signedInRecently: sql<boolean>`${sessionsTable.createdAt} > ${since}`,
      createdAt: sessionsTable.createdAt,
      ...heldFactorsSql(userId),
      mfaRequired: sql<boolean>`exists (select 1 from ${usersTable} where ${usersTable.id} = ${userId} and ${usersTable.mfaRequired})`,
      hasProvenEmail: sql<boolean>`exists (select 1 from ${emailsTable} where ${emailsTable.userId} = ${userId})`,
      hasSystemRole: sql<boolean>`exists (select 1 from ${systemRolesTable} where ${systemRolesTable.userId} = ${userId} and ${systemRolesTable.role} = 'admin')`,
    })
    .from(sessionsTable)
    .where(eq(sessionsTable.id, sessionId));
  return rows.at(0);
}

interface UpdateSessionSteppedUpOpts {
  id: string;
  userId: string;
  via: StepUpProof;
  /** The hash of the step-up cookie the stamp goes out with. */
  secretHash: string;
}

/** Stamps the user's active session as stepped up now; undefined when the session ended or belongs to another user. */
export async function updateSessionSteppedUp(ctx: DbContext, { id, userId, via, secretHash }: UpdateSessionSteppedUpOpts) {
  const now = getIsoDate();
  const rows = await ctx.var.db
    .update(sessionsTable)
    .set({ steppedUpAt: now, steppedUpVia: via, steppedUpSecretHash: secretHash })
    .where(and(eq(sessionsTable.id, id), eq(sessionsTable.userId, userId), activeSessionWhere(now)))
    .returning({ id: sessionsTable.id });
  return rows.at(0);
}
