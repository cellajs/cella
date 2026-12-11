// review status:unreviewed

import type { z } from '@hono/zod-openapi';
import type { UserContext } from '#/core/context';
import { toUser } from '#/modules/entities/stream/audiences';
import { sendSignal } from '#/modules/entities/stream/send-signal';
import { type MarkReadScope, markNotificationsRead } from '#/modules/notification/notification-queries';
import type { markReadBodySchema } from '#/modules/notification/notification-schema';

type MarkReadInput = z.infer<typeof markReadBodySchema>;

/** Marks the caller's notifications read; an id of another user's row updates nothing. */
export async function markReadOp(ctx: UserContext, { ids, contextId }: MarkReadInput) {
  const userId = ctx.var.user.id;
  const scope: MarkReadScope = contextId ? { contextId } : ids ? { ids } : { all: true };
  const updated = await markNotificationsRead(ctx, { userId, scope });
  // The user's other tabs and devices drop the unread badge too.
  if (updated > 0) await sendSignal('notification.read', toUser(userId), {});
  return { updated };
}
