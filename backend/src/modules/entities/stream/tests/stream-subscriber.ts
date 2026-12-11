// review status:unreviewed

import type { SSEStreamingApi } from 'hono/streaming';
import type { StreamSubscriber } from '#/modules/entities/helpers/send-to-stream';
import type { MembershipBaseModel } from '#/modules/memberships/helpers/select';

/** A signed-in user's subscriber on `topicOrg`'s topic. */
export const streamSubscriber = (
  userId: string,
  stream: SSEStreamingApi,
  memberships: MembershipBaseModel[],
  topicOrg: string,
  organizationIds = [topicOrg],
): StreamSubscriber => ({
  id: crypto.randomUUID(),
  topic: `org:${topicOrg}`,
  stream,
  userId,
  sessionId: `session-${userId}`,
  organizationIds: new Set(organizationIds),
  memberships,
});
