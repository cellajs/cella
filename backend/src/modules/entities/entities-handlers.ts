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
import { channelSlugLookup, checkSlugOp } from '#/modules/entities/operations/check-slug';
import { streamCatchupOp } from '#/modules/entities/operations/stream-catchup';
import { membershipsChangedSince, startStreamSessionRecheck } from '#/modules/entities/operations/stream-session-recheck';
import { keepAlive, writeOffset } from '#/modules/entities/stream/frames';
import { organizationTopic, streamSubscriberManager, userTopic } from '#/modules/entities/stream/subscriber-manager';
import { log } from '#/utils/logger';

const app = new OpenAPIHono<Env>();

app.openapi(entityRoutes.checkSlug, async (ctx) => {
  const { slug, entityType } = ctx.req.valid('json');
  return ctx.json(await checkSlugOp(ctx, slug, channelSlugLookup(entityType, ctx.var.organizationId)), 200);
});

app.openapi(entityRoutes.archiveChannel, async (ctx) => {
  return ctx.json(await archiveChannelOp(ctx, { ...ctx.req.valid('json'), archived: true }), 200);
});

app.openapi(entityRoutes.unarchiveChannel, async (ctx) => {
  return ctx.json(await archiveChannelOp(ctx, { ...ctx.req.valid('json'), archived: false }), 200);
});

// Single-process stream caps; 429 triggers standard client reconnect backoff.
const maxStreamsPerUser = 10;
const maxStreamSubscribers = 5000;
// Cap anonymous/memberless streams so they cannot exhaust capacity for members.
const maxOutsiderStreamSubscribers = maxStreamSubscribers / 10;
// Per-tenant cap so one tenant cannot exhaust all process stream slots.
const maxStreamsPerOrganization = tenantPartOf(maxStreamSubscribers);
// Retry-After seconds for cap rejections.
const streamCapRetryAfter = 5;

// In-flight streams per user id counted against the per-user cap before registration.
const admittedStreams = new Map<string, number>();
let outsiderStreams = 0;
// Active and in-flight member streams per organization id (counted once per distinct membership organization).
const streamsByOrganization = new Map<string, number>();

function releaseAdmission(userId: string): void {
  const left = (admittedStreams.get(userId) ?? 1) - 1;
  if (left > 0) admittedStreams.set(userId, left);
  else admittedStreams.delete(userId);
}

function releaseOrganizationStreams(organizationIds: string[]): void {
  for (const organizationId of organizationIds) {
    const left = (streamsByOrganization.get(organizationId) ?? 1) - 1;
    if (left > 0) streamsByOrganization.set(organizationId, left);
    else streamsByOrganization.delete(organizationId);
  }
}

app.openapi(entityRoutes.getMyStream, async (ctx) => {
  const { user, memberships, session } = ctx.var;
  const isOutsider = session.authMethod === 'anonymous' || memberships.length === 0;
  const organizationIds = new Set(memberships.map((membership) => membership.organizationId));
  // Snapshot at admission so release decrements the exact same buckets.
  const cappedOrganizationIds = isOutsider ? [] : [...organizationIds];

  const admitted = admittedStreams.get(user.id) ?? 0;
  if (
    streamSubscriberManager.size >= maxStreamSubscribers ||
    streamSubscriberManager.getByTopic(userTopic(user.id)).length + admitted >= maxStreamsPerUser ||
    (isOutsider && outsiderStreams >= maxOutsiderStreamSubscribers) ||
    cappedOrganizationIds.some((organizationId) => (streamsByOrganization.get(organizationId) ?? 0) >= maxStreamsPerOrganization)
  ) {
    throw new AppError(429, 'too_many_requests', 'warn', { meta: { reason: 'stream_subscriber_cap', retryAfter: streamCapRetryAfter } });
  }
  admittedStreams.set(user.id, admitted + 1);
  if (isOutsider) outsiderStreams += 1;
  for (const organizationId of cappedOrganizationIds) streamsByOrganization.set(organizationId, (streamsByOrganization.get(organizationId) ?? 0) + 1);

  return streamSSE(ctx, async (stream) => {
    // Release admission right before registering; onAbort does not fire if aborted during writeOffset.
    await writeOffset(stream);
    releaseAdmission(user.id);
    if (stream.aborted) {
      if (isOutsider) outsiderStreams -= 1;
      releaseOrganizationStreams(cappedOrganizationIds);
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

    // User topic carries personal membership signals across all organizations.
    streamSubscriberManager.register(subscriber, [...organizationIds].map(organizationTopic));
    startStreamSessionRecheck();
    log.debug('Stream subscriber registered', { subscriberId: subscriber.id, orgCount: organizationIds.size });

    stream.onAbort(
      context.bind(context.active(), () => {
        if (isOutsider) outsiderStreams -= 1;
        releaseOrganizationStreams(cappedOrganizationIds);
        streamSubscriberManager.unregister(subscriber.id);
        log.debug('Stream subscriber disconnected', { subscriberId: subscriber.id });
      }),
    );

    if (await membershipsChangedSince(subscriber, memberships)) return closeStreams([{ subscriber, reason: 'memberships_changed' }]);

    // Flag unreachable CDC in pings so clients fall back to stale-time polling.
    await keepAlive(stream, () => (cdcSocket.isCdcAway() ? cdcAwayPing : ''));
  });
});

app.openapi(entityRoutes.catchUpMyStream, async (ctx) => ctx.json(await streamCatchupOp(ctx, ctx.req.valid('json')), 200));

export const entityHandlers = app;
