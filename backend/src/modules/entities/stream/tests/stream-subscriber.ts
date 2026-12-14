// review:unreviewed

import type { SSEStreamingApi } from 'hono/streaming';
import type { EntityRole } from 'shared';
import type { StreamSubscriber } from '#/modules/entities/helpers/send-to-stream';
import type { MembershipBase } from '#/modules/memberships/helpers/select';

/** A signed-in user's subscriber on `topicOrg`'s topic. */
export const streamSubscriber = (
  userId: string,
  stream: SSEStreamingApi,
  memberships: MembershipBase[],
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

/** A user's membership of an organization, with the fields a send decision reads and no others. */
export const organizationMembership = (organizationId: string, role: EntityRole, userId: string) =>
  ({
    id: `mem-${organizationId}-${userId}`,
    userId,
    channelType: 'organization',
    channelId: organizationId,
    organizationId,
    role,
  }) as MembershipBase;
