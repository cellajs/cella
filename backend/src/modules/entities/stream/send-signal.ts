// review:unreviewed

import type { StreamSignalType } from 'shared/sync/stream-signal-types';
import { accessDecisions, type StreamSubscriber } from '#/modules/entities/helpers/send-to-stream';
import type { Audience } from '#/modules/entities/stream/audiences';
import { sendToSubscribers } from '#/modules/entities/stream/frames';
import { isDeclaredSignal } from '#/modules/entities/stream/signal-registry';
import { computeJitterWindow, organizationTopic, streamSubscriberManager, userTopic } from '#/modules/entities/stream/subscriber-manager';
import type { StreamSignal } from '#/schemas';
import { log } from '#/utils/logger';

function audienceSubscribers(audience: Audience): StreamSubscriber[] {
  if (audience.kind === 'user') return streamSubscriberManager.getByTopic(userTopic(audience.userId));
  const { row, action } = audience;
  const organizationId = row.entityType === 'organization' ? row.id : row.channelIds.organization;
  if (!organizationId) return [];
  const subscribers = streamSubscriberManager.getByTopic(organizationTopic(organizationId));
  const decisions = accessDecisions(subscribers, action, row);
  return subscribers.filter((_, index) => decisions[index]);
}

/**
 * Tells an audience's open streams, with ids only, that something changed: call it after the write commits.
 * Never throws: a type no module declared for this audience is logged and dropped, since the write stands.
 * @param about - Leave `subjectId` out for a signal about many rows; a counted signal adds its change's `counter`.
 *   A signal of one request's write adds its `requestId`.
 */
export async function sendSignal(
  type: StreamSignalType,
  audience: Audience,
  about: { organizationId?: string | null; subjectId?: string | null; counter?: number; requestId?: string | null },
): Promise<void> {
  if (!isDeclaredSignal(type, audience.kind)) {
    log.error('Signal rejected: no module declared this type for this audience', { type, audience: audience.kind });
    return;
  }
  const subscribers = audienceSubscribers(audience);
  if (subscribers.length === 0) return;

  const signal: StreamSignal = { type, organizationId: about.organizationId ?? null, subjectId: about.subjectId ?? null };
  if (about.counter !== undefined) signal.counter = about.counter;
  if (about.requestId) signal.requestId = about.requestId;
  if (audience.kind === 'readers' && audience.row.entityType === 'organization' && audience.row.id) {
    signal.jitterWindow = computeJitterWindow(audience.row.id);
  }
  await sendToSubscribers(subscribers, { event: 'signal', data: signal });
}
