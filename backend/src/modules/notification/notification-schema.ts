// review:unreviewed

import { z } from '@hono/zod-openapi';
import { createSelectSchema } from '#/db/utils/drizzle-schema';
import { notificationPreferencesTable, notificationsTable } from '#/modules/notification/notification-db';
import { booleanTransformSchema, listPageSchema, maxPageSizeSchema, pageQuerySchema, validIdSchema } from '#/schemas';
import { mockUserMinimalBase } from '#/schemas/entity-base-mocks';
import { channelMinimalBaseSchema, minimalBaseSchema, userMinimalBaseSchema } from '#/schemas/minimal-base';

const actorExample = mockUserMinimalBase('notification-actor');
const nullableActorSchema = z.union([
  userMinimalBaseSchema.extend({ givenName: z.string().nullable() }).openapi({
    description: 'User who triggered the notification, with an optional `givenName` for display formatting (null if unset).',
    example: { ...actorExample, givenName: actorExample.name.split(' ')[0] ?? null },
  }),
  z.null(),
]);

/** The stored columns of an inbox row in a response: all but its recipient, activity and email stamp. */
export const notificationRowSchema = createSelectSchema(notificationsTable).omit({ userId: true, activityId: true, emailedAt: true });

// Route params accept ids in place of slugs: `organizationId` and `channelId` deep-link as they are.
export const notificationSchema = notificationRowSchema.extend({
  /** Who caused the notification; null when the actor is no user or the user is gone. */
  actor: nullableActorSchema,
  /** The subject's home channel; null when the subject is gone or the user may not read it. */
  channel: channelMinimalBaseSchema.nullable(),
  /** The row's organization; null once deleted. */
  organization: minimalBaseSchema('organization').nullable(),
  /** The thread's name, as the digest states it: for a comment or reply the row it belongs to, else the subject's own. */
  subjectName: z.string(),
});

/** A page of the inbox holds at most 100 rows: each one identifies its actor, channel and subject. */
export const notificationListQuerySchema = pageQuerySchema.extend({
  maxPageSize: maxPageSizeSchema(100),
  unread: booleanTransformSchema.describe('Return only unread notifications.'),
});

export const notificationListResponseSchema = listPageSchema(notificationSchema).extend({ unreadCount: z.int().min(0) });

/** Omitting both marks every unread notification read; an empty `ids` marks none. */
export const markReadBodySchema = z
  .object({
    ids: validIdSchema.array().max(200).optional(),
    threadId: validIdSchema.optional().describe('Mark all notifications in this thread as read.'),
  })
  .refine((body) => body.ids === undefined || body.threadId === undefined, 'Send ids or threadId, not both');

export const markReadResponseSchema = z.object({ updated: z.number().int().min(0) });

export const preferencesSchema = createSelectSchema(notificationPreferencesTable).pick({ mentionEmails: true, commentEmails: true, digest: true });

export const updatePreferencesBodySchema = preferencesSchema.partial();

export type UpdatePreferencesInput = z.infer<typeof updatePreferencesBodySchema>;
