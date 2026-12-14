// review:unreviewed

import { index, snakeCase, unique, uuid, varchar } from 'drizzle-orm/pg-core';
import { appConfig, roles } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { auditColumns } from '#/db/utils/audit-columns';
import { membershipChannelColumns, membershipChannelForeignKeys, membershipChannelIdCheck } from '#/db/utils/channel-relation-columns';
import { maxLength, tenantIdLength } from '#/db/utils/constraints';
import type { UserId } from '#/db/utils/ids';
import { organizationForeignKey } from '#/db/utils/organization-foreign-key';
import { isoTimestamp } from '#/db/utils/timestamp-columns';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { usersTable } from '#/modules/user/user-db';

/** `held` waits unsent for the draft channel's publish; `declined` bars re-inviting the address until swept. */
export const invitationStatuses = ['held', 'pending', 'declined'] as const;
export type InvitationStatus = (typeof invitationStatuses)[number];

/** Invitations to a channel; an accept replaces the row with a membership. */
export const invitationsTable = snakeCase.table(
  'invitations',
  {
    ...auditColumns(),
    id: uuid().primaryKey().$defaultFn(generateId),
    tenantId: varchar({ length: tenantIdLength })
      .notNull()
      .references(() => tenantsTable.id),
    channelType: varchar({ enum: appConfig.channelEntityTypes }).notNull(),
    channelId: uuid().notNull(),
    email: varchar({ length: maxLength.field }).notNull(),
    userId: uuid()
      .references(() => usersTable.id, { onDelete: 'cascade' })
      .$type<UserId>(),
    role: varchar({ enum: roles.all }).notNull(),
    status: varchar({ enum: invitationStatuses }).notNull().default('pending'),
    /** Moved only by a write that changes `status`: the decline's moment for a declined row, which the sweep ages. */
    statusChangedAt: isoTimestamp().defaultNow().notNull(),
    declinedAt: isoTimestamp(),
    /** When the last email went out; null until the first. */
    emailedAt: isoTimestamp(),
    /**
     * The inviter, credited in its emails and membership; an accept re-checks `updatedBy`, the last manager to send it,
     * else this inviter. A bind, an invitee's resend and a publish's release leave `updatedBy` and `updatedAt` alone.
     */
    createdBy: uuid()
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' })
      .$type<UserId>(),
    organizationId: uuid().notNull(),
    ...membershipChannelColumns(),
  },
  (table) => [
    index('invitations_user_id_idx').on(table.userId),
    index('invitations_created_by_idx').on(table.createdBy),
    index('invitations_tenant_id_idx').on(table.tenantId),
    index('invitations_email_idx').on(table.email),
    index('invitations_org_status_idx').on(table.organizationId, table.status),
    unique('invitations_tenant_email_ctx').on(table.tenantId, table.email, table.channelId),
    organizationForeignKey(table),
    ...membershipChannelForeignKeys(table),
    membershipChannelIdCheck('invitations', table),
  ],
);

export type InvitationModel = typeof invitationsTable.$inferSelect;
export type InsertInvitationModel = typeof invitationsTable.$inferInsert;
