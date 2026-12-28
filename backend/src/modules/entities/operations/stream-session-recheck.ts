// review:unreviewed

import { baseDb } from '#/db/db';
import { admitUserMemberships, sessionMemberships } from '#/middlewares/guard/admitted-bindings';
import { findSessionStates, type SessionState, sessionRejection } from '#/modules/auth/core';
import type { StreamSubscriber } from '#/modules/entities/helpers/send-to-stream';
import { closeStreams, type EndingReason } from '#/modules/entities/helpers/session-streams';
import { streamSubscriberManager } from '#/modules/entities/stream/subscriber-manager';
import { findGrantsByUserIds, type OrganizationGrants } from '#/modules/memberships/memberships-queries';
import { log } from '#/utils/logger';

/** The recheck runs on a timer, without a request, on the base pool. */
const dbCtx = { var: { db: baseDb } };

const recheckIntervalMs = 60_000;

let recheckTimer: ReturnType<typeof setInterval> | null = null;
let rechecking = false;

/** `<membership id>:<role>` pairs in one order, whichever side they come from. */
const sorted = (grants: string[]) => grants.sort().join();

/** Why a stream may not stay open, or null while its session holds and acts with the stream's memberships. */
async function staleReason(
  subscriber: StreamSubscriber,
  session: SessionState | undefined,
  held: OrganizationGrants[],
): Promise<EndingReason | null> {
  if (!session) return 'session_deleted';
  // A revoked row carries its reason (`sessions_revoked_reason_check`); an expired one carries none.
  const rejection = sessionRejection(session);
  if (rejection) return session.revocationReason ?? rejection;

  const person = { id: subscriber.userId, authMethod: session.authMethod, connectionId: session.connectionId };
  const admitted = await admitUserMemberships(dbCtx, person, sessionMemberships(held, session));
  // A membership event changes no topic: only a reconnect registers the stream on the organizations it acts in now.
  const organizationIds = new Set(admitted.map(({ organizationId }) => organizationId));
  const registered = organizationIds.size === subscriber.organizationIds.size && subscriber.organizationIds.isSubsetOf(organizationIds);
  const admittedGrants = admitted.flatMap(({ grants }) => grants.split(','));
  const streamGrants = subscriber.memberships.map(({ id, role }) => `${id}:${role}`);
  return registered && sorted(admittedGrants) === sorted(streamGrants) ? null : 'admission_changed';
}

/**
 * Closes each stream that its session or admitted memberships no longer allow, read past the cache.
 * A revoke or membership event reaches only registered streams: call it for a stream that just registered.
 */
export async function closeStaleStreams(subscribers: StreamSubscriber[]): Promise<void> {
  const [sessions, held] = await Promise.all([
    findSessionStates(dbCtx, { ids: [...new Set(subscribers.map(({ sessionId }) => sessionId))] }),
    findGrantsByUserIds(dbCtx, { userIds: [...new Set(subscribers.map(({ userId }) => userId))] }),
  ]);
  const sessionsById = new Map(sessions.map((session) => [session.id, session]));
  const heldByUser = Map.groupBy(held, ({ userId }) => userId);

  const checked = await Promise.all(
    subscribers.map(async (subscriber) => ({
      subscriber,
      reason: await staleReason(subscriber, sessionsById.get(subscriber.sessionId), heldByUser.get(subscriber.userId) ?? []),
    })),
  );
  const stale = checked.flatMap(({ subscriber, reason }) => (reason ? [{ subscriber, reason }] : []));
  if (stale.length === 0) return;

  await closeStreams(stale);
  log.info('Closed streams whose session or memberships no longer hold', { closed: stale.length });
}

/** Starts the recheck with the first open stream; it stops once no stream is open. Idempotent. */
export function startStreamSessionRecheck(): void {
  if (recheckTimer) return;
  recheckTimer = setInterval(() => {
    if (streamSubscriberManager.size === 0) {
      if (recheckTimer) clearInterval(recheckTimer);
      recheckTimer = null;
      return;
    }
    if (rechecking) return;
    rechecking = true;
    closeStaleStreams(streamSubscriberManager.all())
      .catch((error) => log.error('Stream session recheck failed', { error }))
      .finally(() => {
        rechecking = false;
      });
  }, recheckIntervalMs);
  recheckTimer.unref();
}
