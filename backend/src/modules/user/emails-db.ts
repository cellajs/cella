import { index, snakeCase, uuid, varchar } from 'drizzle-orm/pg-core';
import type { EnabledOAuthProvider, FederationKey } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { maxLength } from '#/db/utils/constraints';
import type { UserId } from '#/db/utils/ids';
import { isoTimestamp, timestampColumns } from '#/db/utils/timestamp-columns';
import { usersTable } from '#/modules/user/user-db';

/**
 * Inboxes proven to belong to an account, each a magic-link sign-in identifier; `users.email` stays the primary.
 * Only a proof writes a row, never a provider's word alone, and no side effect deletes a row.
 */
export const emailsTable = snakeCase.table(
  'emails',
  {
    createdAt: timestampColumns.createdAt,
    id: uuid().primaryKey().$defaultFn(generateId),
    email: varchar({ length: maxLength.field }).notNull().unique(),
    userId: uuid()
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' })
      .$type<UserId>(),
    /** The first proof of the inbox. */
    verifiedAt: isoTimestamp().notNull(),
    /** How the most recent proof came in, an `EmailProof`; not an actor. */
    lastVerifiedVia: varchar({ length: maxLength.field }),
    lastVerifiedAt: isoTimestamp(),
  },
  (table) => [index('emails_user_id_idx').on(table.userId)],
);

/** What proved the inbox: a magic link, a provider address's verification link, or a federation (`provesAddress`). */
export type EmailProof = 'magic' | EnabledOAuthProvider | FederationKey;

export type InsertEmailModel = typeof emailsTable.$inferInsert;
