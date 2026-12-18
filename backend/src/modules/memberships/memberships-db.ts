// review:unreviewed

import { boolean, doublePrecision, index, type PgColumn, snakeCase, unique, uuid, varchar } from 'drizzle-orm/pg-core';
import { appConfig, entityIdColumnName, roles } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { auditColumns } from '#/db/utils/audit-columns';
import { membershipChannelColumns, membershipChannelForeignKeys, membershipChannelIdCheck } from '#/db/utils/channel-relation-columns';
import { tenantIdLength } from '#/db/utils/constraints';
import type { UserId } from '#/db/utils/ids';
import { organizationForeignKey } from '#/db/utils/organization-foreign-key';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { usersTable } from '#/modules/user/user-db';

/** A `(<channel>_id, user_id, hidden)` index per sub-organization channel, for member lookups in a channel. */
const membershipChannelIndexes = (table: Record<string, PgColumn>) =>
  appConfig.channelEntityTypes
    .filter((channelType) => channelType !== 'organization')
    .map((channelType) => {
      const channel = entityIdColumnName(channelType).replace(/_id$/, '');
      return index(`memberships_${channel}_user_hidden_idx`).on(table[appConfig.entityIdColumnKeys[channelType]], table.userId, table.hidden);
    });

/** Memberships of users in an organization and its channels; `tenantId` is half of the organization foreign key. */
export const membershipsTable = snakeCase.table(
  'memberships',
  {
    id: uuid().primaryKey().$defaultFn(generateId),
    tenantId: varchar({ length: tenantIdLength })
      .notNull()
      .references(() => tenantsTable.id),
    channelType: varchar({ enum: appConfig.channelEntityTypes }).notNull(),
    channelId: uuid().notNull(),
    userId: uuid()
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' })
      .$type<UserId>(),
    role: varchar({ enum: roles.all }).notNull(),
    hidden: boolean().default(false).notNull(),
    muted: boolean().default(false).notNull(),
    /** The row ends with the last membership that brings it along; a role change or accepted invite clears the flag. */
    broughtAlong: boolean().default(false).notNull(),
    displayOrder: doublePrecision().notNull(),
    organizationId: uuid().notNull(),
    ...membershipChannelColumns(),
    ...auditColumns(),
  },
  (table) => [
    index('memberships_user_id_idx').on(table.userId),
    index('memberships_created_by_idx').on(table.createdBy),
    index('memberships_updated_by_idx').on(table.updatedBy),
    index('memberships_tenant_id_idx').on(table.tenantId),
    index('memberships_channel_org_role_idx').on(table.channelType, table.organizationId, table.role),
    ...membershipChannelIndexes(table),
    // For the membership lookups of `orgGuard` and the permission checks.
    index('memberships_org_user_tenant_idx').on(table.organizationId, table.userId, table.tenantId),
    unique('memberships_unique_channel').on(table.tenantId, table.userId, table.channelId),
    organizationForeignKey(table),
    ...membershipChannelForeignKeys(table),
    membershipChannelIdCheck('memberships', table),
  ],
);

export type MembershipModel = typeof membershipsTable.$inferSelect;
export type InsertMembershipModel = typeof membershipsTable.$inferInsert;
