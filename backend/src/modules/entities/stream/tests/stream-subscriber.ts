import type { SSEStreamingApi } from 'hono/streaming';
import type { StreamSubscriber } from '#/modules/entities/helpers/dispatch-to-stream';
import type { MembershipBaseModel } from '#/modules/memberships/helpers/select';

/** A signed-in user's subscriber on `topicOrg`'s topic, with no system admin rights or system-access address. */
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
  isSystemAdmin: false,
  systemAccessAllowed: false,
  memberships,
});
