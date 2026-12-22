// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { boolean, foreignKey, index, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { auditColumns } from '#/db/utils/audit-columns';
import { maxLength, tenantIdLength } from '#/db/utils/constraints';
import { defineTable } from '#/db/utils/define-table';
import type { ActorId, UserId } from '#/db/utils/ids';
import { organizationForeignKey } from '#/db/utils/organization-foreign-key';
import { isoTimestamp } from '#/db/utils/timestamp-columns';
import { notificationKinds } from '#/modules/notification/notification-kinds';
import type { preferencesSchema } from '#/modules/notification/notification-schema';
import { usersTable } from '#/modules/user/user-db';

/** Digest cadence options for `notification_preferences.digest`. */
export const digestFrequencies = ['off', 'daily', 'weekly'] as const;
export type DigestFrequency = (typeof digestFrequencies)[number];

/** Column defaults; every reader answers these for a user without a row. */
export const defaultPreferences = { mentionEmails: true, commentEmails: false, digest: 'weekly' } as const satisfies z.infer<
  typeof preferencesSchema
>;

/** Per-recipient inbox rows for mentions and addressed activity, one per recipient and subject; per-user state that CDC excludes. */
export const notificationsTable = defineTable(
  'notifications',
  {
    id: uuid().primaryKey().$defaultFn(generateId),
    createdAt: isoTimestamp().defaultNow().notNull(),
    userId: uuid().notNull().$type<UserId>(),
    /** Who caused the notification: the event's user, else the row's creator; null when neither is known. */
    actorId: uuid().$type<ActorId>(),
    kind: varchar({ enum: notificationKinds }).notNull(),
    /** Product type of the row the notification is about (`subjectId`). */
    productType: varchar({ enum: appConfig.productEntityTypes }).notNull(),
    subjectId: uuid().notNull(),
    /** The subject's thread, from the source's `resolveThreadId`; `subjectId` by default. */
    threadId: uuid().notNull(),
    /** The subject's home channel (`productLocationOf`), also the key of its seen count: badges and inbox agree. */
    channelId: uuid().notNull(),
    channelType: varchar({ length: maxLength.field, enum: appConfig.channelEntityTypes }).notNull(),
    organizationId: uuid().notNull(),
    tenantId: varchar({ length: tenantIdLength }).notNull(),
    /** The CDC activity of the write that told the user. */
    activityId: varchar({ length: 64 }).notNull(),
    readAt: isoTimestamp(),
    /** Set once the row's instant email went out, and on every seeded row; the digest skips it. */
    emailedAt: isoTimestamp(),
  },
  (table) => [
    index('notifications_created_at_index').on(table.createdAt),
    index('notifications_user_unread_index').on(table.userId, table.readAt),
    index('notifications_user_created_index').on(table.userId, table.createdAt.desc()),
    uniqueIndex('notifications_user_subject_index').on(table.userId, table.subjectId),
    foreignKey({ columns: [table.userId], foreignColumns: [usersTable.id] }).onDelete('cascade'),
    // The tenant removal takes the rows with their organization.
    index('notifications_organization_id_index').on(table.organizationId),
    organizationForeignKey(table),
  ],
);

/** Per-user delivery preferences and digest state. */
export const notificationPreferencesTable = defineTable('notification_preferences', {
  userId: uuid()
    .primaryKey()
    .references(() => usersTable.id, { onDelete: 'cascade' })
    .$type<UserId>(),
  /** In-app delivery is never opt-out; only email is. */
  mentionEmails: boolean().notNull().default(defaultPreferences.mentionEmails),
  commentEmails: boolean().notNull().default(defaultPreferences.commentEmails),
  digest: varchar({ enum: digestFrequencies }).notNull().default(defaultPreferences.digest),
  /** Start of the next digest window; null means never digested. */
  lastDigestAt: isoTimestamp(),
  ...auditColumns(),
});

export type NotificationModel = typeof notificationsTable.$inferSelect;
export type InsertNotificationModel = typeof notificationsTable.$inferInsert;
export type NotificationPreferencesModel = typeof notificationPreferencesTable.$inferSelect;
