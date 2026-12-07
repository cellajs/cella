import { OpenAPIHono } from '@hono/zod-openapi';
import { context } from '@opentelemetry/api';
import { streamSSE } from 'hono/streaming';
import { workerAwayPing } from 'shared/sync/stream-ping';
import type { Env } from '#/core/context';
import { AppError } from '#/core/error';
import { cdcWebSocketServer } from '#/lib/cdc-websocket';
import { readMemberships } from '#/middlewares/guard/membership-cache';
import '#/modules/entities/entities-listeners';
import { entityRoutes } from '#/modules/entities/entities-routes';
import type { StreamSubscriber } from '#/modules/entities/helpers/dispatch-to-stream';
import { closeStreams } from '#/modules/entities/helpers/session-streams';
import { archiveChannelOp } from '#/modules/entities/operations/archive-channel';
import { checkSlugOp } from '#/modules/entities/operations/check-slug';
import { streamCatchupOp } from '#/modules/entities/operations/stream-catchup';
import { ensureStreamSessionRecheck } from '#/modules/entities/operations/stream-session-recheck';
import { keepAlive, writeOffset } from '#/modules/entities/stream/helpers';
import { organizationTopic, streamSubscriberManager, userTopic } from '#/modules/entities/stream/subscriber-manager';
import type { MembershipBaseModel } from '#/modules/memberships/helpers/select';
import { log } from '#/utils/logger';
import { isSystemAccessAllowed } from '#/utils/system-access';

const app = new OpenAPIHono<Env>();

app.openapi(entityRoutes.checkSlug, async (ctx) => {
  const { slug, entityType } = ctx.req.valid('json');
  const result = await checkSlugOp(ctx, slug, entityType);
  return result.available ? ctx.body(null, 204) : ctx.body(null, 409);
});

app.openapi(entityRoutes.archiveChannel, async (ctx) => {
  return ctx.json(await archiveChannelOp(ctx, { ...ctx.req.valid('json'), archived: true }), 200);
});

app.openapi(entityRoutes.unarchiveChannel, async (ctx) => {
  return ctx.json(await archiveChannelOp(ctx, { ...ctx.req.valid('json'), archived: false }), 200);
});

// Caps bound memory and dispatch CPU for the single-process stream; both reject with 429 so
// clients use their normal reconnect backoff.
const maxStreamsPerUser = 10;
const maxStreamSubscribers = 5000;
/**
 * The share of that cap outsiders may hold together: anonymous sessions and accounts no tenant admits. Accounts anyone
 * can make never crowd out a member's stream.
 */
const maxOutsiderStreamSubscribers = maxStreamSubscribers / 10;
/** The wait a capped connect is told, in seconds: the client's first reconnect delay, since a cap frees no slot at a known time. */
const streamCapRetryAfter = 5;

/**
 * Streams per user id that passed the caps and are not registered yet: the offset write lies between the check and the
 * registration, so the per-user cap counts them too, and parallel connects cannot all pass it.
 */
const admittedStreams = new Map<string, number>();
/** Streams of outsiders, admitted or registered, against {@link maxOutsiderStreamSubscribers}. */
let outsiderStreams = 0;

/** Gives back one admitted stream of `userId`, at its registration or when it fails before one. */
function releaseAdmission(userId: string): void {
  const left = (admittedStreams.get(userId) ?? 1) - 1;
  if (left > 0) admittedStreams.set(userId, left);
  else admittedStreams.delete(userId);
}

/** The grants a stream decides with: a membership's id and role. */
const grantsOf = (memberships: readonly Pick<MembershipBaseModel, 'id' | 'role'>[]) =>
  memberships
    .map(({ id, role }) => `${id}:${role}`)
    .sort()
    .join();

/**
 * Whether the user's memberships differ from the admitted rows a stream connected with, those of the tenants that
 * refused it aside: a membership event of the moment the stream connected reached no subscriber of it. Read after the
 * registration and past the cache: any later event reaches the stream through the listener. A read that fails counts
 * as a difference.
 */
async function membershipsChangedSince(
  userId: string,
  admitted: readonly MembershipBaseModel[],
  refused: ReadonlyMap<string, unknown>,
): Promise<boolean> {
  try {
    const { memberships } = await readMemberships(userId);
    return grantsOf(memberships.filter(({ tenantId }) => !refused.has(tenantId))) !== grantsOf(admitted);
  } catch (error) {
    log.error('Failed to read the memberships of a stream that connected', { error, userId });
    return true;
  }
}

app.openapi(entityRoutes.getMyStream, async (ctx) => {
  const { user, memberships, refusedTenants, isSystemAdmin, session } = ctx.var;
  // A memberless stream carries its user topic alone.
  const isOutsider = session.authStrategy === 'anonymous' || memberships.length === 0;

  const admitted = admittedStreams.get(user.id) ?? 0;
  if (
    streamSubscriberManager.size >= maxStreamSubscribers ||
    streamSubscriberManager.getByTopic(userTopic(user.id)).length + admitted >= maxStreamsPerUser ||
    (isOutsider && outsiderStreams >= maxOutsiderStreamSubscribers)
  ) {
    throw new AppError(429, 'too_many_requests', 'warn', { meta: { reason: 'stream_subscriber_cap', retryAfter: streamCapRetryAfter } });
  }
  admittedStreams.set(user.id, admitted + 1);
  if (isOutsider) outsiderStreams += 1;

  const organizationIds = new Set(memberships.map((membership) => membership.organizationId));

  return streamSSE(ctx, async (stream) => {
    // Admission ends in the tick that registers, so the stream is counted throughout. onAbort skips a listener added
    // after the abort: a client that left during the write never registers.
    await writeOffset(stream);
    releaseAdmission(user.id);
    if (stream.aborted) {
      if (isOutsider) outsiderStreams -= 1;
      return;
    }

    const subscriber: StreamSubscriber = {
      id: crypto.randomUUID(),
      topic: userTopic(user.id),
      stream,
      userId: user.id,
      sessionId: session.id,
      organizationIds,
      isSystemAdmin,
      systemAccessAllowed: isSystemAccessAllowed(ctx),
      memberships,
    };

    // The user topic carries self-membership events whatever organizations it registered on, so a membership in a new
    // organization reaches the user here and the client reconnects to register on it.
    streamSubscriberManager.register(subscriber, [...organizationIds].map(organizationTopic));
    ensureStreamSessionRecheck();
    log.debug('Stream subscriber registered', { subscriberId: subscriber.id, orgCount: organizationIds.size });

    stream.onAbort(
      context.bind(context.active(), () => {
        if (isOutsider) outsiderStreams -= 1;
        streamSubscriberManager.unregister(subscriber.id);
        log.debug('Stream subscriber disconnected', { subscriberId: subscriber.id });
      }),
    );

    if (await membershipsChangedSince(user.id, memberships, refusedTenants)) return closeStreams([{ subscriber, reason: 'memberships_changed' }]);

    // Every ping says whether a CDC worker reads: without one, live changes are late and the client falls back to a stale time.
    await keepAlive(stream, () => (cdcWebSocketServer.isWorkerAway() ? workerAwayPing : ''));
  });
});

app.openapi(entityRoutes.catchUpMyStream, async (ctx) => ctx.json(await streamCatchupOp(ctx, ctx.req.valid('json')), 200));

export const entityHandlers = app;
