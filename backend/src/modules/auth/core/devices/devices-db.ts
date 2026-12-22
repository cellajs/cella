// review:unreviewed

import { index, jsonb, primaryKey, uuid, varchar } from 'drizzle-orm/pg-core';
import { defineTable } from '#/db/utils/define-table';
import type { UserId } from '#/db/utils/ids';
import { isoTimestamp, timestampColumns } from '#/db/utils/timestamp-columns';
import type { PushSubscription } from '#/modules/push/push-schema';
import { usersTable } from '#/modules/user/user-db';

/**
 * Browsers a user signed in from, remembered after sessions expire; a first insert makes a sign-in new.
 * The device id lives only in the browser's cookie: the hash is a per-user HMAC, unrelated between users.
 */
export const devicesTable = defineTable(
  'devices',
  {
    userId: uuid()
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' })
      .$type<UserId>(),
    deviceIdHash: varchar({ length: 64 }).notNull(),
    /** The first sign-in from this browser. */
    createdAt: timestampColumns.createdAt,
    lastSignInAt: isoTimestamp().notNull(),
    /** When the last new sign-in email for this row went out; the per-user daily budget counts these. */
    emailedAt: isoTimestamp(),
    /** Where the user's pushes to this browser go; null while push is off. It outlasts an expired session and goes with a revoked one. */
    pushSubscription: jsonb().$type<PushSubscription>(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.deviceIdHash] }),
    index('devices_user_id_emailed_at_idx').on(table.userId, table.emailedAt),
    index('devices_last_sign_in_at_idx').on(table.lastSignInAt),
  ],
);
