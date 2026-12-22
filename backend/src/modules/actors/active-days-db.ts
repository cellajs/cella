// review:unreviewed

import { date, index, primaryKey, uuid } from 'drizzle-orm/pg-core';
import { defineTable } from '#/db/utils/define-table';
import type { UserId } from '#/db/utils/ids';
import { organizationsTable } from '#/modules/organization/organization-db';
import { usersTable } from '#/modules/user/user-db';

/**
 * A user's last two active days in an organization, in the organization's zone; the pair outlives a membership.
 * Per user: no tenant policy, no CDC.
 */
export const activeDaysTable = defineTable(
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
