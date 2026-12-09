import { foreignKey, index, snakeCase, uuid, varchar } from 'drizzle-orm/pg-core';
import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import type { UserId } from '#/db/utils/ids';
import { isoTimestamp } from '#/db/utils/timestamp-columns';
import { usersTable } from '#/modules/user/user-db';

/** Per-user seen marks inside the seen window (`seenWindowMs`); excluded from CDC and without RLS. */
export const seenByTable = snakeCase.table(
  'seen_by',
  {
    id: uuid().primaryKey().$defaultFn(generateId),
    userId: uuid().notNull().$type<UserId>(),
    productId: uuid().notNull(),
    productType: varchar({ enum: appConfig.productEntityTypes }).notNull(),
    createdAt: isoTimestamp().defaultNow().notNull(),
  },
  (table) => [
    // Not unique: `insertSeenBy` keeps one row per user and product under a lock.
    index('seen_by_user_product_index').on(table.userId, table.productId),
    index('seen_by_created_at_index').on(table.createdAt),
    foreignKey({ columns: [table.userId], foreignColumns: [usersTable.id] }).onDelete('cascade'),
  ],
);
