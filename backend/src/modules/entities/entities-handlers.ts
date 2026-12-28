// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import { context } from '@opentelemetry/api';
import { streamSSE } from 'hono/streaming';
import { appConfig } from 'shared';
import { tenantPartOf } from 'shared/tenant-part';
import { AppError } from '#/core/app-error';
import type { Env } from '#/core/context';
import { cdcSocket } from '#/lib/cdc-socket';
import '#/modules/entities/entities-listeners';
import { entityRoutes } from '#/modules/entities/entities-routes';
import type { StreamSubscriber } from '#/modules/entities/helpers/send-to-stream';
import { closeStreams } from '#/modules/entities/helpers/session-streams';
import { archiveChannelOp } from '#/modules/entities/operations/archive-channel';
import { catchUpMyStreamOp } from '#/modules/entities/operations/catch-up-my-stream';
import { checkSlugOp } from '#/modules/entities/operations/check-slug';
import { closeStaleStreams, startStreamSessionRecheck } from '#/modules/entities/operations/stream-session-recheck';
import { keepAlive, writeOffset } from '#/modules/entities/stream/frames';
import { organizationTopic, reconnectSpreadMs, streamSubscriberManager, userTopic } from '#/modules/entities/stream/subscriber-manager';
import type { StreamPing } from '#/schemas';
import { log } from '#/utils/logger';

const app = new OpenAPIHono<Env>();

app.openapi(entityRoutes.checkSlug, async (ctx) => {
  const { slug, entityType } = ctx.req.valid('json');
  return ctx.json(await checkSlugOp(ctx, slug, { entityType, organizationId: ctx.var.organizationId }), 200);
});

app.openapi(entityRoutes.archiveChannel, async (ctx) => {
  return ctx.json(await archiveChannelOp(ctx, { ...ctx.req.valid('json'), archived: true }), 200);
});

app.openapi(entityRoutes.unarchiveChannel, async (ctx) => {
  return ctx.json(await archiveChannelOp(ctx, { ...ctx.req.valid('json'), archived: false }), 200);
});

// Single-process stream caps; 429 triggers standard client reconnect backoff.
const maxStreamsPerUser = 10;
const maxStreamSubscribers = appConfig.maxStreamsPerProcess;
// Cap anonymous/memberless streams so they cannot exhaust capacity for members.
const maxOutsiderStreamSubscribers = maxStreamSubscribers / 10;
// Per-tenant cap so one tenant cannot exhaust all process stream slots.
const maxStreamsPerOrganization = tenantPartOf(maxStreamSubscribers);
// Retry-After seconds for cap rejections.
const streamCapRetryAfter = 5;

let outsiderStreams = 0;
// Open member streams per organization id (counted once per distinct membership organization).
const streamsByOrganization = new Map<string, number>();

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

  // No await between these checks and the registration below: each open stream counts against every cap.
  if (
    streamSubscriberManager.size >= maxStreamSubscribers ||
    streamSubscriberManager.getByTopic(userTopic(user.id)).length >= maxStreamsPerUser ||
    (isOutsider && outsiderStreams >= maxOutsiderStreamSubscribers) ||
    cappedOrganizationIds.some((organizationId) => (streamsByOrganization.get(organizationId) ?? 0) >= maxStreamsPerOrganization)
  ) {
    throw new AppError(429, 'too_many_requests', 'warn', { meta: { reason: 'stream_subscriber_cap', retryAfter: streamCapRetryAfter } });
  }
  if (isOutsider) outsiderStreams += 1;
  for (const organizationId of cappedOrganizationIds) streamsByOrganization.set(organizationId, (streamsByOrganization.get(organizationId) ?? 0) + 1);

  return streamSSE(ctx, async (stream) => {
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

    // The client starts its catchup on `offset`: a change sent after that catchup must find the subscriber registered.
    await writeOffset(stream);
    if (stream.aborted) return;

    // A member removed while the stream connected would keep receiving row ids: a failed check closes the stream too.
    await closeStaleStreams([subscriber]).catch((error) => {
      log.error('Failed to check a stream that connected', { error, userId: user.id });
      return closeStreams([{ subscriber, reason: 'check_failed' }]);
    });

    // Each ping tells the facts of its moment: unreachable CDC, and the spread for a reconnect by the streams open now.
    const ping = (): StreamPing => ({ cdcAway: cdcSocket.isCdcAway(), reconnectSpreadMs: reconnectSpreadMs() });
    await keepAlive(stream, () => JSON.stringify(ping()));
  });
});

app.openapi(entityRoutes.catchUpMyStream, async (ctx) => ctx.json(await catchUpMyStreamOp(ctx, ctx.req.valid('json')), 200));

export const entityHandlers = app;
