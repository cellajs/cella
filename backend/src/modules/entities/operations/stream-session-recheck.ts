// review status:unreviewed

import { baseDb } from '#/db/db';
import { admitUserMemberships, sessionMemberships } from '#/middlewares/guard/admitted-bindings';
import { findSessionStates, sessionRefusal } from '#/modules/auth/core';
import type { StreamSubscriber } from '#/modules/entities/helpers/send-to-stream';
import { closeStreams, type EndingReason } from '#/modules/entities/helpers/session-streams';
import { streamSubscriberManager } from '#/modules/entities/stream/subscriber-manager';
import type { MembershipBaseModel } from '#/modules/memberships/helpers/select';
import { findMembershipsByUserIds } from '#/modules/memberships/memberships-queries';
import { log } from '#/utils/logger';

/** The recheck runs on a timer, without a request, on the base pool. */
const dbCtx = { var: { db: baseDb } };

const recheckIntervalMs = 60_000;

let recheckTimer: ReturnType<typeof setInterval> | null = null;
let rechecking = false;

type SessionState = Awaited<ReturnType<typeof findSessionStates>>[number];
type HeldMembership = Awaited<ReturnType<typeof findMembershipsByUserIds>>[number];

/** Why the session ends a stream, or null while it still holds. */
function staleSessionReason(session: SessionState | undefined): EndingReason | null {
  if (!session) return 'session_deleted';
  // A revoked row carries its reason (`sessions_revocation_reason_check`); an expired one carries none.
  const refusal = sessionRefusal(session);
  return refusal ? (session.revocationReason ?? refusal) : null;
}

/** The memberships the stream's session acts with now, admitted as `userGuard` admits a request's. */
async function admittedMemberships(subscriber: StreamSubscriber, session: SessionState, held: HeldMembership[]) {
  const person = { id: subscriber.userId, authMethod: session.authMethod, connectionId: session.connectionId };
  return admitUserMemberships(dbCtx, person, sessionMemberships(held, session));
}

const sameIds = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((id) => b.has(id));

const grantsOf = (memberships: readonly Pick<MembershipBaseModel, 'id' | 'role'>[]) =>
  memberships
    .map(({ id, role }) => `${id}:${role}`)
    .sort()
    .join();

/**
 * Whether the stream's session now acts with other memberships than the admitted rows it connected with.
 * Read after the registration and past the cache: a membership event while connecting reached no subscriber.
 */
export async function membershipsChangedSince(subscriber: StreamSubscriber, connectedWith: readonly MembershipBaseModel[]): Promise<boolean> {
  try {
    const [session] = await findSessionStates(dbCtx, { ids: [subscriber.sessionId] });
    if (!session) return true;
    const held = await findMembershipsByUserIds(dbCtx, { userIds: [subscriber.userId] });
    return grantsOf(await admittedMemberships(subscriber, session, held)) !== grantsOf(connectedWith);
  } catch (error) {
    log.error('Failed to read the memberships of a stream that connected', { error, userId: subscriber.userId });
    return true;
  }
}

/**
 * Closes each open stream that its session or admitted organizations no longer allow.
 * A revoke closes only registered streams: the recheck closes a stream whose session was revoked before registering.
 */
export async function recheckStreamSessions(): Promise<void> {
  const subscribers = streamSubscriberManager.all();
  if (subscribers.length === 0) return;

  const sessions = await findSessionStates(dbCtx, { ids: [...new Set(subscribers.map((subscriber) => subscriber.sessionId))] });

  const sessionsById = new Map(sessions.map((session) => [session.id, session]));

  const stale: { subscriber: StreamSubscriber; reason: EndingReason }[] = [];
  const live: { subscriber: StreamSubscriber; session: SessionState }[] = [];
  for (const subscriber of subscribers) {
    const session = sessionsById.get(subscriber.sessionId);
    const reason = staleSessionReason(session);
    if (reason) stale.push({ subscriber, reason });
    else if (session) live.push({ subscriber, session });
  }

  if (live.length > 0) {
    const userIds = [...new Set(live.map(({ subscriber }) => subscriber.userId))];
    const heldByUser = Map.groupBy(await findMembershipsByUserIds(dbCtx, { userIds }), ({ userId }) => userId);
    const admissions = await Promise.all(
      live.map(async ({ subscriber, session }) => ({
        subscriber,
        admitted: await admittedMemberships(subscriber, session, heldByUser.get(subscriber.userId) ?? []),
      })),
    );
    for (const { subscriber, admitted } of admissions) {
      const organizationIds = new Set(admitted.map(({ organizationId }) => organizationId));
      if (!sameIds(organizationIds, subscriber.organizationIds)) stale.push({ subscriber, reason: 'admission_changed' });
    }
  }
  if (stale.length === 0) return;

  await closeStreams(stale);
  log.info('Closed streams whose session no longer holds', { closed: stale.length });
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
    recheckStreamSessions()
      .catch((error) => log.error('Stream session recheck failed', { error }))
      .finally(() => {
        rechecking = false;
      });
  }, recheckIntervalMs);
  recheckTimer.unref();
}
