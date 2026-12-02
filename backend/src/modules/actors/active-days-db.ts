import { date, index, primaryKey, snakeCase, uuid } from 'drizzle-orm/pg-core';
import type { UserId } from '#/db/utils/ids';
import { organizationsTable } from '#/modules/organization/organization-db';
import { usersTable } from '#/modules/user/user-db';

/**
 * A user's last active day in an organization and the active day before it, in the organization's zone, which a
 * request span names (`middlewares/active-days.ts`). The pair outlives a membership: a member who returns reads as
 * returning. It goes with the user row and with the organization. Per user: no tenant policy, no CDC.
 */
export const activeDaysTable = snakeCase.table(
  'active_days',
  {
    userId: uuid()
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' })
      .$type<UserId>(),
    organizationId: uuid()
      .notNull()
      .references(() => organizationsTable.id, { onDelete: 'cascade' }),
    lastDay: date({ mode: 'string' }).notNull(),
    /** Null until a second active day. */
    previousDay: date({ mode: 'string' }),
  },
  (table) => [primaryKey({ columns: [table.userId, table.organizationId] }), index('active_days_organization_index').on(table.organizationId)],
);
