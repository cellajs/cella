// review:unreviewed

import { boolean, doublePrecision, index, type PgColumn, unique, uuid, varchar } from 'drizzle-orm/pg-core';
import { appConfig, entityIdColumnName, roles } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { auditColumns } from '#/db/utils/audit-columns';
import {
  channelRoleCheck,
  membershipChannelColumns,
  membershipChannelForeignKeys,
  membershipChannelIdCheck,
} from '#/db/utils/channel-relation-columns';
import { defineTable } from '#/db/utils/define-table';
import type { UserId } from '#/db/utils/ids';
import { usersTable } from '#/modules/user/user-db';

/** A `(<channel>_id, user_id, hidden)` index per sub-organization channel, for member lookups in a channel. */
const membershipChannelIndexes = (table: Record<string, PgColumn>) =>
  appConfig.channelEntityTypes
    .filter((channelType) => channelType !== 'organization')
    .map((channelType) => {
      const channel = entityIdColumnName(channelType).replace(/_id$/, '');
      return index(`memberships_${channel}_user_hidden_idx`).on(table[appConfig.entityIdColumnKeys[channelType]], table.userId, table.hidden);
    });

/** Memberships of users in an organization and its channels. */
export const membershipsTable = defineTable(
  'memberships',
  {
    id: uuid().primaryKey().$defaultFn(generateId),
    channelType: varchar({ enum: appConfig.channelEntityTypes }).notNull(),
    channelId: uuid().notNull(),
    userId: uuid()
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' })
      .$type<UserId>(),
    role: varchar({ enum: roles.all }).notNull(),
    hidden: boolean().default(false).notNull(),
    muted: boolean().default(false).notNull(),
    displayOrder: doublePrecision().notNull(),
    organizationId: uuid().notNull(),
    ...membershipChannelColumns(),
    ...auditColumns(),
  },
  (table) => [
    index('memberships_user_id_idx').on(table.userId),
    // A channel's members and its holders of one role, for a query that identifies the channel alone.
    index('memberships_channel_id_role_idx').on(table.channelId, table.role),
    ...membershipChannelIndexes(table),
    // Its `(organization_id, user_id)` start serves the membership lookups of `orgGuard` and the permission checks.
    unique('memberships_unique_channel').on(table.organizationId, table.userId, table.channelId),
    ...membershipChannelForeignKeys(table),
    membershipChannelIdCheck('memberships', table),
    channelRoleCheck('memberships', table),
  ],
);

export type MembershipModel = typeof membershipsTable.$inferSelect;
export type InsertMembershipModel = typeof membershipsTable.$inferInsert;
