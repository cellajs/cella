// review:unreviewed

import type { SessionRevocationReason } from '#/modules/auth/core';
import type { StreamSubscriber } from '#/modules/entities/helpers/send-to-stream';
import { writeError } from '#/modules/entities/stream/frames';
import { streamSubscriberManager } from '#/modules/entities/stream/subscriber-manager';
import { log } from '#/utils/logger';
import { withinTimeout } from '#/utils/within-timeout';

/** Reason the server closes an SSE stream. */
export type EndingReason =
  | SessionRevocationReason
  | 'user_deleted'
  | 'session_revoked'
  | 'session_expired'
  | 'session_deleted'
  | 'connection_inactive'
  | 'admission_changed'
  | 'tenant_status_changed'
  | 'check_failed'
  | 'send_failed'
  | 'resync';

/** The browser may still hold a session after these; every other reason means the session or its user is gone. */
const reconnectReasons = new Set<EndingReason>([
  'replaced',
  'connection_inactive',
  'admission_changed',
  'tenant_status_changed',
  'check_failed',
  'send_failed',
  'resync',
]);

const errorWriteTimeoutMs = 1000;

// Times out the error write before aborting so stalled clients cannot block cleanup.
// Streams keep HTTP 200; EventSource stops on the 401 from its next reconnect.
async function closeStream(subscriber: StreamSubscriber, reason: EndingReason): Promise<void> {
  streamSubscriberManager.unregister(subscriber.id);
  const code = reconnectReasons.has(reason) ? 'reconnect' : 'unauthorized';
  await withinTimeout(writeError(subscriber.stream, { code, message: reason }), errorWriteTimeoutMs);
  subscriber.stream.abort();
}

/** Closes streams in parallel so stalled clients do not block others. */
export async function closeStreams(closings: { subscriber: StreamSubscriber; reason: EndingReason }[]): Promise<void> {
  await Promise.allSettled(
    closings.map(({ subscriber, reason }) =>
      closeStream(subscriber, reason).catch((error) => log.error('Failed to close a stream', { error, reason, subscriberId: subscriber.id })),
    ),
  );
}

async function closeStreamsWhere(filter: (subscriber: StreamSubscriber) => boolean, reason: EndingReason): Promise<number> {
  const closings = streamSubscriberManager
    .all()
    .filter(filter)
    .map((subscriber) => ({ subscriber, reason }));
  await closeStreams(closings);
  return closings.length;
}

/** Closes all streams subscribed to any of `organizationIds` so clients reconnect and catch up. */
export async function closeOrganizationStreams(
  organizationIds: string[],
  reason: 'tenant_status_changed' | 'admission_changed' | 'send_failed' = 'tenant_status_changed',
): Promise<void> {
  await closeStreamsWhere((subscriber) => organizationIds.some((id) => subscriber.organizationIds.has(id)), reason);
}

/** Closes all open streams: each client reconnects, and its catchup returns the new generation of the sync counters. */
export async function resyncStreams(): Promise<void> {
  const closed = await closeStreamsWhere(() => true, 'resync');
  if (closed > 0) log.info('Closed every stream for a resync', { closed });
}
