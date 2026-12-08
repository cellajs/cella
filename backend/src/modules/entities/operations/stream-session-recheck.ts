import { baseDb } from '#/db/db';
import { admitUserMemberships, sessionMemberships } from '#/middlewares/guard/admitted-bindings';
import { findSessionStates, findSystemPowerHolders, sessionRefusal } from '#/modules/auth/core';
import type { StreamSubscriber } from '#/modules/entities/helpers/dispatch-to-stream';
import { closeStreams, type EndingReason } from '#/modules/entities/helpers/session-streams';
import { streamSubscriberManager } from '#/modules/entities/stream/subscriber-manager';
import type { MembershipBaseModel } from '#/modules/memberships/helpers/select';
import { findMembershipsByUserIds } from '#/modules/memberships/memberships-queries';
import { log } from '#/utils/logger';

/** The recheck runs on a timer, without a request, on the base pool. */
const dbCtx = { var: { db: baseDb } };

/** How often the recheck reads the session behind every open stream. */
const recheckIntervalMs = 60_000;

let recheckTimer: ReturnType<typeof setInterval> | null = null;
let rechecking = false;

type SessionState = Awaited<ReturnType<typeof findSessionStates>>[number];
type HeldMembership = Awaited<ReturnType<typeof findMembershipsByUserIds>>[number];

/** Why a stream must close now for its session or system power, or null while both still hold what the stream was opened with. */
function staleSessionReason(subscriber: StreamSubscriber, session: SessionState | undefined, systemAdmins: Set<string>): EndingReason | null {
  if (!session) return 'session_deleted';
  // A revoked row carries its reason (`sessions_revocation_reason_check`); an expired one carries none.
  const refusal = sessionRefusal(session);
  if (refusal) return session.revocationReason ?? refusal;
  // A session through a connection acts while the connection is active, as `resolveSession` decides a request.
  if (session.connectionId && session.connectionStatus !== 'active') return 'connection_inactive';
  // The stream reads as system admin while the user holds system power and it connected from an allowed address.
  if (subscriber.isSystemAdmin !== (subscriber.systemAccessAllowed && systemAdmins.has(subscriber.userId))) {
    return subscriber.isSystemAdmin ? 'system_role_removed' : 'system_role_granted';
  }
  return null;
}

/** The memberships the stream's session acts with now, admitted as `userGuard` admits a request's. */
async function admittedMemberships(subscriber: StreamSubscriber, session: SessionState, held: HeldMembership[]) {
  const person = { id: subscriber.userId, authStrategy: session.authStrategy, connectionId: session.connectionId };
  const { admitted } = await admitUserMemberships(dbCtx, { person, isSystemAdmin: subscriber.isSystemAdmin }, sessionMemberships(held, session));
  return admitted;
}

const sameIds = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((id) => b.has(id));

/** The grants a stream decides with: a membership's id and role. */
const grantsOf = (memberships: readonly Pick<MembershipBaseModel, 'id' | 'role'>[]) =>
  memberships
    .map(({ id, role }) => `${id}:${role}`)
    .sort()
    .join();

/**
 * Whether the memberships the stream's session acts with now differ from the admitted rows it connected with: a
 * membership event of the moment it connected reached no subscriber of it. Read after the registration and past the
 * cache, and admitted as `userGuard` admits: an embedded session compares its connection's tenant alone. Any later
 * event reaches the stream through the listener. A read that fails counts as a difference.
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
 * Reads the session behind every open stream again and closes each stream that must end: its session expired, was
 * revoked between its session check and its registration (the revoke closes only the streams registered by then) or
 * went with its user, its connection is no longer active, or system power was lost or gained since the stream connected
 * (the role, or the account's last factor). A stream whose session the tenants now admit to other organizations than the stream registered on closes
 * too: a demo ended by the clock, a sign-in policy refuses the session since an identity was connected, or another
 * process changed a tenant. The client reconnects on `access_changed`.
 */
export async function recheckStreamSessions(): Promise<void> {
  const subscribers = streamSubscriberManager.all();
  if (subscribers.length === 0) return;

  const sessions = await findSessionStates(dbCtx, { ids: [...new Set(subscribers.map((subscriber) => subscriber.sessionId))] });

  const adminIds = [
    ...new Set(subscribers.filter((subscriber) => subscriber.isSystemAdmin || subscriber.systemAccessAllowed).map(({ userId }) => userId)),
  ];
  const admins = adminIds.length === 0 ? [] : await findSystemPowerHolders(dbCtx, { userIds: adminIds });

  const sessionsById = new Map(sessions.map((session) => [session.id, session]));
  const systemAdmins = new Set(admins.map(({ userId }) => userId));

  const stale: { subscriber: StreamSubscriber; reason: EndingReason }[] = [];
  const live: { subscriber: StreamSubscriber; session: SessionState }[] = [];
  for (const subscriber of subscribers) {
    const session = sessionsById.get(subscriber.sessionId);
    const reason = staleSessionReason(subscriber, session, systemAdmins);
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
export function ensureStreamSessionRecheck(): void {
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
  // A pending recheck never keeps the process alive at shutdown.
  recheckTimer.unref();
}
