// review:unreviewed

import { sql } from 'drizzle-orm';
import { check, index, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { generateId } from 'shared/utils/entity-id';
import { maxLength } from '#/db/utils/constraints';
import { defineTable } from '#/db/utils/define-table';
import type { UserId } from '#/db/utils/ids';
import { isoTimestamp, timestampColumns } from '#/db/utils/timestamp-columns';
import { knownAuthMethods } from '#/modules/auth/core/auth-methods';
import { sessionsTable } from '#/modules/auth/core/sessions/sessions-db';
import { tokenKinds } from '#/modules/auth/core/tokens/token-policies';
import { connectionsTable } from '#/modules/connections/connections-db';
import { ltiResourceLinksTable } from '#/modules/lti-platform/lti-resource-links-db';
import { invitationsTable } from '#/modules/memberships/invitations-db';
import { organizationsTable } from '#/modules/organization/organization-db';
import { usersTable } from '#/modules/user/user-db';

/** Issued tokens of every kind; expired rows go in the nightly retention run (`appConfig.retention`). */
export const tokensTable = defineTable(
  'tokens',
  {
    id: uuid().primaryKey().$defaultFn(generateId),
    secretHash: varchar({ length: maxLength.field }).notNull(),
    /** Hash of the cookie that ties the token to one browser: a redeemed link's single-use value, or an `lti-handoff`'s browser key. */
    singleUseToken: varchar({ length: maxLength.field }),
    kind: varchar({ enum: tokenKinds }).notNull(),
    /** Null on a handoff token, which goes to another system. */
    email: varchar({ length: maxLength.field }),
    /** For a handoff token: the organization it acts for. */
    organizationId: uuid().references(() => organizationsTable.id, { onDelete: 'cascade' }),
    userId: uuid()
      .references(() => usersTable.id, { onDelete: 'cascade' })
      .$type<UserId>(),
    /** A membership invitation's link goes with its row: no answered or deleted invitation keeps an active link. */
    invitationId: uuid().references(() => invitationsTable.id, { onDelete: 'cascade' }),
    /** For a sign-in link: the invitation the asking browser had followed, accepted at the click on any device. */
    followedInvitationId: uuid().references(() => invitationsTable.id, { onDelete: 'set null' }),
    redirectPath: varchar({ length: maxLength.field }),
    /** A step-up link stamps only this session; an LTI launch record is spent only in this session. */
    sessionId: uuid().references(() => sessionsTable.id, { onDelete: 'cascade' }),
    /** For an `mfa-challenge`: the method the sign-in started with, recorded on the resulting mfa session. */
    authMethod: varchar({ enum: knownAuthMethods }),
    /**
     * For an `mfa-challenge` SSO sign-in: its connection; for an `lti-nonce`: the connection the launch must use;
     * for a `magic` recovery link: the connection whose institution asserted the address.
     */
    connectionId: uuid().references(() => connectionsTable.id, { onDelete: 'set null' }),
    /** For an `lti-launch` record: the resource link it launches. A removed placement takes its active launches along. */
    ltiResourceLinkId: uuid().references(() => ltiResourceLinksTable.id, { onDelete: 'cascade' }),
    createdBy: uuid()
      .references(() => usersTable.id, { onDelete: 'cascade' })
      .$type<UserId>(),
    createdAt: timestampColumns.createdAt,
    expiresAt: timestampColumns.expiresAt,
    redeemedAt: isoTimestamp(),
  },
  (table) => [
    index('tokens_secret_hash_kind_idx').on(table.secretHash, table.kind),
    index('tokens_user_id_idx').on(table.userId),
    index('tokens_created_by_idx').on(table.createdBy),
    index('tokens_single_use_token_idx').on(table.kind, table.singleUseToken),
    // Tokens are found by session when it is deleted or a token issued for a session is replaced; most hold null.
    index('tokens_session_id_idx').on(table.sessionId).where(sql`${table.sessionId} is not null`),
    // An invitation's tokens are found when its row is deleted or a new link replaces them; most hold null.
    index('tokens_invitation_id_idx').on(table.invitationId).where(sql`${table.invitationId} is not null`),
    index('tokens_followed_invitation_id_idx').on(table.followedInvitationId).where(sql`${table.followedInvitationId} is not null`),
    // One step-up code per session: of two concurrent requests that both cleared the old code, the later insert fails.
    uniqueIndex('tokens_step_up_session_id_idx').on(table.sessionId).where(sql`${table.kind} = 'step-up'`),
    // A token is issued to an address or for an organization, never both: reads type the column its kind carries as non-null.
    check('tokens_subject_check', sql`(${table.email} IS NULL) <> (${table.organizationId} IS NULL)`),
    // Every invitation link belongs to a membership invitation.
    check('tokens_invitation_check', sql`${table.kind} <> 'invitation' OR ${table.invitationId} IS NOT NULL`),
  ],
);

/** The full row, secret hashes included: only `tokens/` reads it. */
export type UnsafeTokenModel = typeof tokensTable.$inferSelect;
export type InsertTokenModel = typeof tokensTable.$inferInsert;
