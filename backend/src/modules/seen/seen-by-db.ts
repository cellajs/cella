// review status:unreviewed

import { foreignKey, index, primaryKey, snakeCase, uuid, varchar } from 'drizzle-orm/pg-core';
import { appConfig } from 'shared';
import type { UserId } from '#/db/utils/ids';
import { isoTimestamp } from '#/db/utils/timestamp-columns';
import { usersTable } from '#/modules/user/user-db';

/** Per-user seen marks inside the seen window (`seenWindowMs`), one per user and product; excluded from CDC and without RLS. */
export const seenByTable = snakeCase.table(
  'seen_by',
  {
    userId: uuid().notNull().$type<UserId>(),
    productId: uuid().notNull(),
    productType: varchar({ enum: appConfig.productEntityTypes }).notNull(),
    createdAt: isoTimestamp().defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.productId] }),
    index('seen_by_created_at_index').on(table.createdAt),
    foreignKey({ columns: [table.userId], foreignColumns: [usersTable.id] }).onDelete('cascade'),
  ],
);
