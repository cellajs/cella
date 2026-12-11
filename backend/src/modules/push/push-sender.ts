// review status:unreviewed

import { createHash } from 'node:crypto';
import { appConfig } from 'shared';
import type { NotificationPushPayload } from 'shared/push-payload';
import { chunks } from 'shared/utils/chunks';
import { getVapidHeaders, type RequestOptions, sendNotification, WebPushError } from 'web-push';
import { baseDb } from '#/db/db';
import { env } from '#/env';
import { streamSubscriberManager, userTopic } from '#/modules/entities/stream/subscriber-manager';
import { isPushServiceEndpoint } from '#/modules/push/helpers/push-service-endpoint';
import { deleteSubscriptionsByEndpoints, findSubscriptionsByUserIds } from '#/modules/push/push-queries';
import { log } from '#/utils/logger';

export type { NotificationPushPayload };

/** Parallel sends per batch; push services rate-limit aggressively above small bursts. */
const concurrency = 8;

/** Socket idle limit, connecting included: a push service silent this long is abandoned and the batch moves on. */
const sendTimeoutMs = 10_000;

/** Cap on a `Retry-After` pause: a longer pause would drop more pushes than it spares the service. */
const maxServicePauseMs = 60 * 60 * 1000;

/**
 * Topic header of a channel's pushes (RFC 8030 §5.4): an offline device gets only the latest push per channel.
 * Hashed, since the push service reads the header in the clear, and cut to the 32 characters the header allows.
 */
const topicOf = (channelId: string) => createHash('sha256').update(channelId).digest('base64url').slice(0, 32);

/** A 429 throttles the whole push service, identified by the endpoint's host. */
const serviceOf = (endpoint: string) => new URL(endpoint).host;

/** When a 429's `Retry-After` (seconds or an HTTP date) ends, in epoch ms; null for a missing or unreadable header. */
function retryAfterEnd(error: WebPushError, now: number): number | null {
  const value = error.headers?.['retry-after'];
  if (!value) return null;
  const seconds = Number(value);
  const end = Number.isFinite(seconds) ? now + seconds * 1000 : Date.parse(value);
  return Number.isNaN(end) ? null : Math.min(end, now + maxServicePauseMs);
}

type VapidDetails = NonNullable<RequestOptions['vapidDetails']>;

/** Undefined until checked; null while sending is off. */
let vapid: VapidDetails | null | undefined;

/** Checks the VAPID keys and subject on first use: a value web-push refuses turns sending off, logged once. */
function getVapid(): VapidDetails | null {
  if (vapid !== undefined) return vapid;
  vapid = null;
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey } = env;
  if (!appConfig.has.push || !publicKey || !privateKey) return vapid;
  const subject = env.VAPID_SUBJECT ?? appConfig.frontendUrl;
  try {
    // web-push checks the subject and both keys whenever it signs a token; this token is never sent.
    getVapidHeaders('https://push.example', subject, publicKey, privateKey, 'aes128gcm');
    vapid = { subject, publicKey, privateKey };
  } catch (error) {
    log.error('Push sending is off: the VAPID keys or subject are invalid', {
      reason: error instanceof Error ? error.message : String(error),
      subject,
    });
  }
  return vapid;
}

/** Sending needs the flag AND both keys, accepted by web-push; otherwise the module is receive-only. */
export function isPushSendConfigured(): boolean {
  return getVapid() !== null;
}

/** The VAPID public key while sending is on, else null: a browser subscribes only where a push can reach it. */
export function getVapidPublicKey(): string | null {
  return getVapid()?.publicKey ?? null;
}

interface SendableSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Injected so the batch logic tests without a push service. */
export interface PushSendDeps {
  send: (subscription: SendableSubscription, payload: string, topic: string) => Promise<void>;
  findSubscriptions: (userIds: string[]) => Promise<SendableSubscription[]>;
  deleteGoneEndpoints: (endpoints: string[]) => Promise<void>;
  hasOpenStream: (userId: string) => boolean;
  /** Throttled hosts, each with the epoch ms its `Retry-After` ends; send passes skip a host until that moment. */
  throttledServices: Map<string, number>;
}

/** The sender runs from the fan-out, outside any request. */
const dbCtx = { var: { db: baseDb } };

const defaultDeps: PushSendDeps = {
  send: async ({ endpoint, p256dh, auth }, payload, topic) => {
    const vapidDetails = getVapid();
    if (!vapidDetails) throw new Error('Push sending is off');
    await sendNotification({ endpoint, keys: { p256dh, auth } }, payload, { TTL: 60 * 60 * 24, timeout: sendTimeoutMs, topic, vapidDetails });
  },
  findSubscriptions: (userIds) => findSubscriptionsByUserIds(dbCtx, { userIds }),
  deleteGoneEndpoints: (endpoints) => deleteSubscriptionsByEndpoints(dbCtx, { endpoints }),
  // A live SSE connection keeps the inbox current: a push would only spend the browser's silent-push budget.
  hasOpenStream: (userId) => streamSubscriberManager.getByTopic(userTopic(userId)).length > 0,
  throttledServices: new Map(),
};

/**
 * Pushes one payload to every subscriber among `userIds` without an open stream; never throws: the inbox row is the durable copy.
 * A subscription answered 403 stays stored: a VAPID key deployed by mistake answers 403 for every subscription.
 */
export async function sendNotificationPush(userIds: string[], payload: NotificationPushPayload, deps: PushSendDeps = defaultDeps): Promise<void> {
  try {
    const withoutStream = userIds.filter((userId) => !deps.hasOpenStream(userId));
    if (withoutStream.length === 0) return;

    // Never sends to a host outside `pushServiceHosts`, also for rows stored under an earlier host list or check.
    const stored = await deps.findSubscriptions(withoutStream);
    const subscriptions = stored.filter((row) => isPushServiceEndpoint(row.endpoint));
    const skipped = stored.length - subscriptions.length;
    if (skipped > 0) {
      log.warn('Push subscriptions skipped: their host is not in pushServiceHosts', { count: skipped, activityId: payload.activityId });
    }
    if (subscriptions.length === 0) return;

    const body = JSON.stringify(payload);
    const topic = topicOf(payload.channelId);
    const gone: string[] = [];
    let refused = 0;
    // Services that answered 429 in this pass, and per service the pushes dropped, the refused one included.
    const throttled = new Set<string>();
    const dropped = new Map<string, number>();
    const drop = (service: string) => dropped.set(service, (dropped.get(service) ?? 0) + 1);
    const isThrottled = (service: string) => {
      const end = deps.throttledServices.get(service);
      if (end !== undefined && end <= Date.now()) deps.throttledServices.delete(service);
      return throttled.has(service) || deps.throttledServices.has(service);
    };

    for (const batch of chunks(subscriptions, concurrency)) {
      await Promise.all(
        batch.map(async (subscription) => {
          const service = serviceOf(subscription.endpoint);
          if (isThrottled(service)) {
            drop(service);
            return;
          }
          try {
            await deps.send(subscription, body, topic);
          } catch (error) {
            // A timeout or connection error has no status code; the error says what happened.
            if (!(error instanceof WebPushError)) {
              log.warn('Push delivery failed', { error, activityId: payload.activityId });
              return;
            }
            const { statusCode } = error;
            if (statusCode === 404 || statusCode === 410) gone.push(subscription.endpoint);
            else if (statusCode === 403) refused++;
            else if (statusCode === 429) {
              throttled.add(service);
              drop(service);
              const end = retryAfterEnd(error, Date.now());
              if (end !== null) deps.throttledServices.set(service, end);
            }
            // The error holds the endpoint, which is never logged; the body holds the push service's reason.
            else log.warn('Push delivery failed', { statusCode, body: String(error.body).slice(0, 500), activityId: payload.activityId });
          }
        }),
      );
    }

    await deps.deleteGoneEndpoints(gone);
    if (refused > 0) {
      log.warn('Push services refused the VAPID token (403): mismatched VAPID keys, or keys changed after these subscriptions', {
        count: refused,
        activityId: payload.activityId,
      });
    }
    if (dropped.size > 0) {
      log.warn('Push services rate-limited; their pushes of this notification dropped', {
        dropped: Object.fromEntries(dropped),
        activityId: payload.activityId,
      });
    }
  } catch (error) {
    log.error('Push send pass failed', { error, activityId: payload.activityId });
  }
}
