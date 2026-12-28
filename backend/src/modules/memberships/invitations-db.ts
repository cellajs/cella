// review:unreviewed

import { index, unique, uuid, varchar } from 'drizzle-orm/pg-core';
import { hierarchy, nonEmpty, roles } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { auditColumns } from '#/db/utils/audit-columns';
import {
  channelRoleCheck,
  membershipChannelColumns,
  membershipChannelForeignKeys,
  membershipChannelIdCheck,
} from '#/db/utils/channel-relation-columns';
import { maxLength } from '#/db/utils/constraints';
import { defineTable } from '#/db/utils/define-table';
import type { UserId } from '#/db/utils/ids';
import { isoTimestamp } from '#/db/utils/timestamp-columns';
import { usersTable } from '#/modules/user/user-db';

/** `draft` waits unsent for its channel's publish; `declined` bars re-inviting the address until swept. */
const invitationStatuses = ['draft', 'pending', 'declined'] as const;
export type InvitationStatus = (typeof invitationStatuses)[number];

/** Invitations to a channel; an accept replaces the row with a membership. */
export const invitationsTable = defineTable(
  'invitations',
  {
    ...auditColumns(),
    id: uuid().primaryKey().$defaultFn(generateId),
    channelType: varchar({ enum: nonEmpty(hierarchy.channelTypes) }).notNull(),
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
     * The inviter, credited in its emails and membership. `updatedBy` is the last manager to send it: a bind, an
     * invitee's resend and a publish's release leave `updatedBy` and `updatedAt` alone.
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
    index('invitations_email_idx').on(table.email),
    // A channel's invitations, for a query that identifies the channel alone.
    index('invitations_channel_id_email_idx').on(table.channelId, table.email),
    // The organization stays in the unique key: a channel id of another organization never collides. Its start serves the seat count.
    unique('invitations_organization_email_ctx').on(table.organizationId, table.email, table.channelId),
    ...membershipChannelForeignKeys(table),
    membershipChannelIdCheck('invitations', table),
    channelRoleCheck('invitations', table),
  ],
);

export type InvitationModel = typeof invitationsTable.$inferSelect;
export type InsertInvitationModel = typeof invitationsTable.$inferInsert;
