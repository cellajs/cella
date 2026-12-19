// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import { context } from '@opentelemetry/api';
import { streamSSE } from 'hono/streaming';
import { cdcAwayPing } from 'shared/sync/stream-ping';
import { tenantPartOf } from 'shared/tenant-part';
import type { Env } from '#/core/context';
import { AppError } from '#/core/error';
import { cdcSocket } from '#/lib/cdc-socket';
import '#/modules/entities/entities-listeners';
import { entityRoutes } from '#/modules/entities/entities-routes';
import type { StreamSubscriber } from '#/modules/entities/helpers/send-to-stream';
import { closeStreams } from '#/modules/entities/helpers/session-streams';
import { archiveChannelOp } from '#/modules/entities/operations/archive-channel';
import { checkSlugOp } from '#/modules/entities/operations/check-slug';
import { streamCatchupOp } from '#/modules/entities/operations/stream-catchup';
import { membershipsChangedSince, startStreamSessionRecheck } from '#/modules/entities/operations/stream-session-recheck';
import { keepAlive, writeOffset } from '#/modules/entities/stream/frames';
import { organizationTopic, streamSubscriberManager, userTopic } from '#/modules/entities/stream/subscriber-manager';
import { log } from '#/utils/logger';

const app = new OpenAPIHono<Env>();

app.openapi(entityRoutes.checkSlug, async (ctx) => {
  const { slug, entityType } = ctx.req.valid('json');
  const result = await checkSlugOp(ctx, slug, entityType);
  return result.free ? ctx.body(null, 204) : ctx.body(null, 409);
});

app.openapi(entityRoutes.archiveChannel, async (ctx) => {
  return ctx.json(await archiveChannelOp(ctx, { ...ctx.req.valid('json'), archived: true }), 200);
});

app.openapi(entityRoutes.unarchiveChannel, async (ctx) => {
  return ctx.json(await archiveChannelOp(ctx, { ...ctx.req.valid('json'), archived: false }), 200);
});

// Bounds memory and dispatch CPU of the single-process stream; a 429 sends the client into its usual reconnect backoff.
const maxStreamsPerUser = 10;
const maxStreamSubscribers = 5000;
/** Cap on outsider streams (anonymous or memberless): accounts anyone can make never crowd out a member's stream. */
const maxOutsiderStreamSubscribers = maxStreamSubscribers / 10;
/** Cap on the streams of one tenant's members: they never take every place of the process. */
const maxStreamsPerTenant = tenantPartOf(maxStreamSubscribers);
/** Retry-After in seconds: the client's first reconnect delay, since a cap frees no place at a known time. */
const streamCapRetryAfter = 5;

/** Admitted but unregistered streams per user id: the per-user cap counts them, or parallel connects all pass it. */
const admittedStreams = new Map<string, number>();
/** Outsider streams, admitted or registered. */
let outsiderStreams = 0;
/** Member streams per tenant id, admitted or registered; a stream counts once for each tenant of its memberships. */
const streamsByTenant = new Map<string, number>();

function releaseAdmission(userId: string): void {
  const left = (admittedStreams.get(userId) ?? 1) - 1;
  if (left > 0) admittedStreams.set(userId, left);
  else admittedStreams.delete(userId);
}

function releaseTenantStreams(tenantIds: string[]): void {
  for (const tenantId of tenantIds) {
    const left = (streamsByTenant.get(tenantId) ?? 1) - 1;
    if (left > 0) streamsByTenant.set(tenantId, left);
    else streamsByTenant.delete(tenantId);
  }
}

app.openapi(entityRoutes.getMyStream, async (ctx) => {
  const { user, memberships, session } = ctx.var;
  // A memberless stream carries its user topic alone.
  const isOutsider = session.authMethod === 'anonymous' || memberships.length === 0;
  // Taken at admission: the memberships of an open stream change, and its release gives back what it took.
  const tenantIds = isOutsider ? [] : [...new Set(memberships.map((membership) => membership.tenantId))];

  const admitted = admittedStreams.get(user.id) ?? 0;
  if (
    streamSubscriberManager.size >= maxStreamSubscribers ||
    streamSubscriberManager.getByTopic(userTopic(user.id)).length + admitted >= maxStreamsPerUser ||
    (isOutsider && outsiderStreams >= maxOutsiderStreamSubscribers) ||
    tenantIds.some((tenantId) => (streamsByTenant.get(tenantId) ?? 0) >= maxStreamsPerTenant)
  ) {
    throw new AppError(429, 'too_many_requests', 'warn', { meta: { reason: 'stream_subscriber_cap', retryAfter: streamCapRetryAfter } });
  }
  admittedStreams.set(user.id, admitted + 1);
  if (isOutsider) outsiderStreams += 1;
  for (const tenantId of tenantIds) streamsByTenant.set(tenantId, (streamsByTenant.get(tenantId) ?? 0) + 1);

  const organizationIds = new Set(memberships.map((membership) => membership.organizationId));

  return streamSSE(ctx, async (stream) => {
    // Release in the tick that registers to stay counted; onAbort never fires for a stream aborted during the write.
    await writeOffset(stream);
    releaseAdmission(user.id);
    if (stream.aborted) {
      if (isOutsider) outsiderStreams -= 1;
      releaseTenantStreams(tenantIds);
      return;
    }

    const subscriber: StreamSubscriber = {
      id: crypto.randomUUID(),
      topic: userTopic(user.id),
      stream,
      userId: user.id,
      sessionId: session.id,
      organizationIds,
      memberships,
    };

    // The user topic carries the user's own membership signals for any organization: a new membership makes the client reconnect.
    streamSubscriberManager.register(subscriber, [...organizationIds].map(organizationTopic));
    startStreamSessionRecheck();
    log.debug('Stream subscriber registered', { subscriberId: subscriber.id, orgCount: organizationIds.size });

    stream.onAbort(
      context.bind(context.active(), () => {
        if (isOutsider) outsiderStreams -= 1;
        releaseTenantStreams(tenantIds);
        streamSubscriberManager.unregister(subscriber.id);
        log.debug('Stream subscriber disconnected', { subscriberId: subscriber.id });
      }),
    );

    if (await membershipsChangedSince(subscriber, memberships)) return closeStreams([{ subscriber, reason: 'memberships_changed' }]);

    // A ping flags an absent CDC: live changes are late and the client falls back to a stale time.
    await keepAlive(stream, () => (cdcSocket.isCdcAway() ? cdcAwayPing : ''));
  });
});

app.openapi(entityRoutes.catchUpMyStream, async (ctx) => ctx.json(await streamCatchupOp(ctx, ctx.req.valid('json')), 200));

export const entityHandlers = app;
