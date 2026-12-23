// review:unreviewed

import { sql } from 'drizzle-orm';
import { check, index, integer, uuid, varchar } from 'drizzle-orm/pg-core';
import { generateId } from 'shared/utils/entity-id';
import { writerColumn } from '#/db/utils/audit-columns';
import { maxLength } from '#/db/utils/constraints';
import { defineTable } from '#/db/utils/define-table';
import type { UserId } from '#/db/utils/ids';
import { servedColumns } from '#/db/utils/served-columns';
import { isoTimestamp, timestampColumns } from '#/db/utils/timestamp-columns';
import { knownAuthMethods, stepUpProofs } from '#/modules/auth/core/auth-methods';
import { connectionsTable } from '#/modules/connections/connections-db';
import { usersTable } from '#/modules/user/user-db';

/**
 * `mfa` when the sign-in proved a second factor (`steppedUpVia` at creation), `regular` otherwise.
 * It outlives `steppedUpVia`, which holds the last proof: a later emailed code replaces it.
 */
const sessionKinds = ['regular', 'mfa'] as const;
export type SessionKind = (typeof sessionKinds)[number];

/**
 * Why a session was revoked before its expiry; `replaced` means a newer session in the same browser took its place,
 * `iframe_closed` that the iframe of an embedded session went.
 */
const sessionRevocationReasons = ['sign_out', 'other_session', 'mfa_enabled', 'admin_revoke', 'session_cap', 'replaced', 'iframe_closed'] as const;
export type SessionRevocationReason = (typeof sessionRevocationReasons)[number];

/**
 * A revoked session keeps its row for the sessions list; expired rows go in the nightly sweep (`appConfig.retention`).
 * `secretHash` holds the hash of the session cookie's token, never the token.
 */
export const sessionsTable = defineTable(
  'sessions',
  {
    id: uuid().primaryKey().$defaultFn(generateId),
    secretHash: varchar({ length: maxLength.field }).notNull(),
    kind: varchar({ enum: sessionKinds }).notNull().default('regular'),
    userId: uuid()
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' })
      .$type<UserId>(),
    deviceName: varchar({ length: maxLength.field }),
    deviceType: varchar({ enum: ['desktop', 'mobile'] })
      .notNull()
      .default('desktop'),
    deviceOs: varchar({ length: maxLength.field }),
    deviceOsVersion: varchar({ length: maxLength.field }),
    browser: varchar({ length: maxLength.field }),
    /** The method that started the sign-in; an MFA completion keeps it and stamps `steppedUpVia`. */
    authMethod: varchar({ enum: knownAuthMethods }).notNull(),
    /** The connection an SSO sign-in or an LTI launch came through; null for every other method. */
    connectionId: uuid().references(() => connectionsTable.id, { onDelete: 'set null' }),
    ipHash: varchar({ length: 64 }),
    ipSubnetHash: varchar({ length: 64 }),
    ipRegionCode: varchar({ length: 2 }),
    ipAsn: integer(),
    /** The network the sign-in came from, such as a mobile carrier: the name of its ASN. */
    ipAsnName: varchar({ length: maxLength.field }),
    deviceIdHash: varchar({ length: 64 }),
    /** Hash of the LTI launch's browser key cookie, which the session's token needs; null for an ordinary session. */
    browserKeyHash: varchar({ length: 64 }),
    createdAt: timestampColumns.createdAt,
    expiresAt: timestampColumns.expiresAt,
    revokedAt: isoTimestamp(),
    /** The actor whose request revoked the session; null when the server did it during a sign-in. */
    revokedBy: writerColumn(),
    revocationReason: varchar({ enum: sessionRevocationReasons }),
    /** The last step-up; account-security actions need it recent. */
    steppedUpAt: isoTimestamp(),
    steppedUpVia: varchar({ enum: stepUpProofs }),
    /** Hash of the step-up cookie: the step-up stamp counts only for a browser presenting that cookie. */
    steppedUpSecretHash: varchar({ length: maxLength.field }),
  },
  (table) => [
    index('sessions_secret_hash_idx').on(table.secretHash),
    index('sessions_user_id_idx').on(table.userId),
    index('sessions_user_id_ip_hash_idx').on(table.userId, table.ipHash),
    index('sessions_ip_subnet_hash_idx').on(table.ipSubnetHash),
    index('sessions_user_id_device_id_hash_idx').on(table.userId, table.deviceIdHash),
    check('sessions_revoked_reason_check', sql`(${table.revokedAt} IS NULL) = (${table.revocationReason} IS NULL)`),
  ],
);

// `revokedBy` stays in the table for the audit trail: a response identifies no writer by its raw id.
const { revokedBy: _revokedBy, ...responseColumns } = servedColumns(sessionsTable);
/** Every column but the secrets and `revokedBy`: what any response may carry. */
export const servedSessionColumns = responseColumns;

const { id, userId, kind, authMethod, connectionId, createdAt, expiresAt } = servedSessionColumns;
/** The columns of {@link SessionFacts}. */
export const sessionFactColumns = { id, userId, kind, authMethod, connectionId, createdAt, expiresAt };

/** A session row as {@link servedSessionColumns} reads it. */
export type SessionModel = Omit<typeof sessionsTable.$inferSelect, 'secretHash' | 'steppedUpSecretHash' | 'browserKeyHash' | 'revokedBy'>;

/** What the guards know about a session: fixed when it was created, so the auth cache may hold them until it ends. */
export type SessionFacts = Pick<SessionModel, keyof typeof sessionFactColumns>;

export type InsertSessionModel = typeof sessionsTable.$inferInsert;
