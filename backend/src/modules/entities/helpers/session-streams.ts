// review:unreviewed

import { cdcSocket } from '#/lib/cdc-socket';
import type { SessionRevocationReason } from '#/modules/auth/core';
import type { StreamSubscriber } from '#/modules/entities/helpers/send-to-stream';
import { writeError, writePing } from '#/modules/entities/stream/frames';
import { reconnectSpreadMs, streamSubscriberManager } from '#/modules/entities/stream/subscriber-manager';
import type { StreamPing } from '#/schemas';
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

const lastWritesTimeoutMs = 1000;

/**
 * Closes streams in parallel so stalled clients do not block others.
 * Each gets one more ping, for its client to spread the reconnect over the streams closed here and not over all open ones.
 */
export async function closeStreams(closings: { subscriber: StreamSubscriber; reason: EndingReason }[]): Promise<void> {
  const ping = JSON.stringify({ cdcAway: cdcSocket.isCdcAway(), reconnectSpreadMs: reconnectSpreadMs(closings.length) } satisfies StreamPing);
  await Promise.allSettled(
    closings.map(({ subscriber, reason }) =>
      closeStream(subscriber, reason, ping).catch((error) => log.error('Failed to close a stream', { error, reason, subscriberId: subscriber.id })),
    ),
  );
}

// Times out the last writes before aborting so stalled clients cannot block cleanup.
// Streams keep HTTP 200; EventSource stops on the 401 from its next reconnect.
async function closeStream({ id, stream }: StreamSubscriber, reason: EndingReason, ping: string): Promise<void> {
  streamSubscriberManager.unregister(id);
  const code = reconnectReasons.has(reason) ? 'reconnect' : 'unauthorized';
  await withinTimeout(
    writePing(stream, ping).then(() => writeError(stream, { code, message: reason })),
    lastWritesTimeoutMs,
  );
  stream.abort();
}

/** Closes all streams subscribed to any of `organizationIds` so clients reconnect and catch up. */
export async function closeOrganizationStreams(
  organizationIds: string[],
  reason: 'tenant_status_changed' | 'admission_changed' | 'send_failed' | 'resync' = 'tenant_status_changed',
): Promise<void> {
  const ending = new Set(organizationIds);
  const subscribers = streamSubscriberManager.all().filter((subscriber) => !ending.isDisjointFrom(subscriber.organizationIds));
  await closeStreams(subscribers.map((subscriber) => ({ subscriber, reason })));
}

/** Closes all open streams, as the API does before it stops: each client reconnects and catches up. */
export async function resyncStreams(): Promise<void> {
  const subscribers = streamSubscriberManager.all();
  await closeStreams(subscribers.map((subscriber) => ({ subscriber, reason: 'resync' })));
  if (subscribers.length > 0) log.info('Closed every stream for a resync', { closed: subscribers.length });
}
