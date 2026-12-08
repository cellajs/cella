import type { z } from '@hono/zod-openapi';
import type { UserContext } from '#/core/context';
import {
  countUnreadByUser,
  type FindNotificationsOpts,
  findChannelsMinimal,
  findNotificationsByUser,
  findUsersMinimal,
  type InboxReader,
} from '#/modules/notification/notification-queries';
import type { notificationSchema } from '#/modules/notification/notification-schema';
import { findContextNames } from '#/modules/notification/notification-sources';
import { findReadableSubjectIds } from '#/modules/notification/operations/readable-subjects';
import { accessFrom } from '#/permissions/access';
import { toMinimalBase } from '#/schemas/minimal-base';

type NotificationResponse = z.infer<typeof notificationSchema>;

type GetNotificationsInput = Omit<FindNotificationsOpts, keyof InboxReader>;

/**
 * The inbox page and its unread count in one response: the badge never disagrees with the list.
 * A row whose subject the user may no longer read comes with no actor, no channel and an empty subject name.
 */
export async function getNotificationsOp(ctx: UserContext, input: GetNotificationsInput) {
  const reader = {
    userId: ctx.var.user.id,
    tenantIds: [...new Set(ctx.var.memberships.map(({ tenantId }) => tenantId))],
    isSystemAdmin: ctx.var.isSystemAdmin,
  };

  const [{ items: rows, total }, unreadCount] = await Promise.all([
    findNotificationsByUser(ctx, { ...reader, ...input }),
    countUnreadByUser(ctx, reader),
  ]);

  const readable = await findReadableSubjectIds(accessFrom(ctx), rows);
  const readableRows = rows.filter((row) => readable.has(row.subjectId));

  const [actors, channels, contextNames] = await Promise.all([
    findUsersMinimal(ctx, { userIds: rows.map((row) => row.actorId).filter((id): id is string => id !== null) }),
    findChannelsMinimal(ctx, { channelIds: [...readableRows.map((row) => row.channelId), ...rows.map((row) => row.organizationId)] }),
    findContextNames(readableRows.map((row) => ({ ...row, id: row.contextId }))),
  ]);

  const items: NotificationResponse[] = rows.map((row) => {
    const organization = channels.get(row.organizationId);
    return {
      ...row,
      actor: (readable.has(row.subjectId) && row.actorId && actors.get(row.actorId)) || null,
      channel: (readable.has(row.subjectId) && channels.get(row.channelId)) || null,
      organization: organization ? toMinimalBase('organization', organization) : null,
      subjectName: contextNames.get(row.contextId) ?? '',
    };
  });

  return { items, total, unreadCount };
}
