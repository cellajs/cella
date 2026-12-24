// review:unreviewed

import type { SessionRevocationReason } from '#/modules/auth/core';
import type { StreamSubscriber } from '#/modules/entities/helpers/send-to-stream';
import { writeError } from '#/modules/entities/stream/frames';
import { streamSubscriberManager } from '#/modules/entities/stream/subscriber-manager';
import type { StreamErrorPayload } from '#/schemas';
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
  | 'memberships_changed'
  | 'tenant_status_changed'
  | 'admission_changed'
  | 'send_failed'
  | 'resync';

const revoked: StreamErrorPayload = { code: 'unauthorized', message: 'Session revoked' };

// `session_replaced` prompts reconnect with the new session; `unauthorized` ends the stream permanently.
const streamEndings: Record<EndingReason, StreamErrorPayload> = {
  sign_out: revoked,
  other_session: revoked,
  mfa_enabled: revoked,
  admin_revoke: revoked,
  session_cap: revoked,
  iframe_closed: revoked,
  user_deleted: revoked,
  session_revoked: revoked,
  replaced: { code: 'session_replaced', message: 'Session replaced' },
  session_expired: { code: 'unauthorized', message: 'Session expired' },
  session_deleted: { code: 'unauthorized', message: 'Session ended' },
  connection_inactive: { code: 'access_changed', message: "The session's connection is not active" },
  memberships_changed: { code: 'access_changed', message: 'Memberships changed while the stream connected' },
  tenant_status_changed: { code: 'access_changed', message: "The tenant's status changed" },
  admission_changed: { code: 'access_changed', message: 'The organizations the session may act in changed' },
  send_failed: { code: 'resync', message: 'A change could not be sent' },
  resync: { code: 'resync', message: 'Sync counters were rebuilt' },
};

const errorWriteTimeoutMs = 1000;

// Times out the error write before aborting so stalled clients cannot block cleanup.
// Streams keep HTTP 200; EventSource stops on the 401 from its next reconnect.
async function closeStream(subscriber: StreamSubscriber, reason: EndingReason): Promise<void> {
  streamSubscriberManager.unregister(subscriber.id);
  await withinTimeout(writeError(subscriber.stream, streamEndings[reason]), errorWriteTimeoutMs);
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

/** Closes all open streams with `resync` so reconnecting clients refetch. */
export async function resyncStreams(): Promise<void> {
  const closed = await closeStreamsWhere(() => true, 'resync');
  if (closed > 0) log.info('Closed every stream for a resync', { closed });
}
