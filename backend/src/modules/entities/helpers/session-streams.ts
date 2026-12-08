import type { SessionRevocationReason } from '#/modules/auth/core';
import type { StreamSubscriber } from '#/modules/entities/helpers/dispatch-to-stream';
import { writeError } from '#/modules/entities/stream/helpers';
import { streamSubscriberManager } from '#/modules/entities/stream/subscriber-manager';
import type { StreamErrorPayload } from '#/schemas';
import { log } from '#/utils/logger';
import { withinTimeout } from '#/utils/within-timeout';

/** Why the server closes a stream. */
export type EndingReason =
  | SessionRevocationReason
  | 'user_deleted'
  | 'session_revoked'
  | 'session_expired'
  | 'session_deleted'
  | 'connection_inactive'
  | 'system_role_removed'
  | 'system_role_granted'
  | 'memberships_changed'
  | 'tenant_status_changed'
  | 'admission_changed'
  | 'resync';

const revoked: StreamErrorPayload = { code: 'unauthorized', message: 'Session revoked' };

/** `session_replaced` makes the client reconnect with the newer session; `unauthorized` ends the stream for good. */
const streamEndings: Record<EndingReason, StreamErrorPayload> = {
  sign_out: revoked,
  other_session: revoked,
  mfa_enabled: revoked,
  admin_revoke: revoked,
  session_cap: revoked,
  user_deleted: revoked,
  session_revoked: revoked,
  replaced: { code: 'session_replaced', message: 'Session replaced' },
  session_expired: { code: 'unauthorized', message: 'Session expired' },
  session_deleted: { code: 'unauthorized', message: 'Session ended' },
  connection_inactive: { code: 'access_changed', message: "The session's connection is not active" },
  system_role_removed: { code: 'access_changed', message: 'System role removed' },
  system_role_granted: { code: 'access_changed', message: 'System role granted' },
  memberships_changed: { code: 'access_changed', message: 'Memberships changed while the stream connected' },
  tenant_status_changed: { code: 'access_changed', message: "The tenant's status changed" },
  admission_changed: { code: 'access_changed', message: 'The organizations the session may act in changed' },
  resync: { code: 'resync', message: 'Sync books were rebuilt' },
};

const errorWriteTimeoutMs = 1000;

/**
 * A client that stopped reading never takes the error: the error write times out before the abort.
 * The stream still answers 200, never a 204: a stock EventSource stops at the 401 its one reconnect gets.
 */
async function closeStream(subscriber: StreamSubscriber, reason: EndingReason): Promise<void> {
  streamSubscriberManager.unregister(subscriber.id);
  await withinTimeout(writeError(subscriber.stream, streamEndings[reason]), errorWriteTimeoutMs);
  subscriber.stream.abort();
}

/** Closes streams in parallel: a client that stopped reading holds up none of the others. */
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

/** Closes the streams of `organizationIds` when the memberships that apply change without a membership write. */
export async function closeOrganizationStreams(
  organizationIds: string[],
  reason: 'tenant_status_changed' | 'admission_changed' = 'tenant_status_changed',
): Promise<void> {
  await closeStreamsWhere((subscriber) => organizationIds.some((id) => subscriber.organizationIds.has(id)), reason);
}

/** Closes every stream with `resync`: on reconnect, the catch-up makes each client refetch. */
export async function resyncStreams(): Promise<void> {
  const closed = await closeStreamsWhere(() => true, 'resync');
  if (closed > 0) log.info('Closed every stream for a resync', { closed });
}
