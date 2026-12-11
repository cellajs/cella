// review status:unreviewed

import { index, snakeCase, text, uuid, varchar } from 'drizzle-orm/pg-core';
import { generateId } from 'shared/utils/entity-id';
import { maxLength } from '#/db/utils/constraints';
import type { UserId } from '#/db/utils/ids';
import { isoTimestamp, timestampColumns } from '#/db/utils/timestamp-columns';
import { usersTable } from '#/modules/user/user-db';

/** Web Push subscriptions, one per user and browser; not tenant-scoped: read without RLS and excluded from CDC. */
export const pushSubscriptionsTable = snakeCase.table(
  'push_subscriptions',
  {
    id: uuid().primaryKey().$defaultFn(generateId),
    userId: uuid()
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' })
      .$type<UserId>(),
    /** Push service URL, unique: the upsert's conflict target. */
    endpoint: text().notNull().unique(),
    /** Client public key (`getKey('p256dh')`), base64url. */
    p256dh: text().notNull(),
    /** Auth secret (`getKey('auth')`), base64url. */
    auth: text().notNull(),

    /** Coarse device hint for the user's own subscription list; never parsed. */
    userAgent: varchar({ length: maxLength.field }),
    createdAt: timestampColumns.createdAt,
    /** Bumped on every re-subscribe; retention removes rows unseen for `retention.pushSubscriptionDaysUnseen`. */
    lastSeenAt: isoTimestamp().notNull(),
  },
  (table) => [index('push_subscriptions_user_index').on(table.userId)],
);
