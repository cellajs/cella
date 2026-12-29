// review:unreviewed

import { appConfig } from 'shared';
import { dbPoolPressure } from '#/db/db';
import { otel } from '#/lib/tracing';
import type { StreamSubscriber } from '#/modules/entities/helpers/send-to-stream';
import type { MembershipBase } from '#/modules/memberships/helpers/select';

/** The topic of a user's own stream events: its membership changes and the end of its sessions. */
export const userTopic = (userId: string) => `user:${userId}`;

/** The topic of an organization's product events. */
export const organizationTopic = (organizationId: string) => `org:${organizationId}`;

/** O(1) lookup by topic; a subscriber may register on several topics. */
class StreamSubscriberManager {
  private readonly subscribers = new Map<string, StreamSubscriber>();
  private readonly byTopic = new Map<string, Set<string>>();
  /** Every topic each subscriber registered on, so unregister leaves its id in none. */
  private readonly topicsOf = new Map<string, Set<string>>();

  register(subscriber: StreamSubscriber, additionalTopics: string[] = []): void {
    this.subscribers.set(subscriber.id, subscriber);

    const topics = this.topicsOf.get(subscriber.id) ?? new Set<string>();
    for (const topic of [subscriber.topic, ...additionalTopics]) {
      if (!topic) continue;
      topics.add(topic);
      const set = this.byTopic.get(topic) ?? new Set<string>();
      set.add(subscriber.id);
      this.byTopic.set(topic, set);
    }
    this.topicsOf.set(subscriber.id, topics);
  }

  unregister(id: string): void {
    for (const topic of this.topicsOf.get(id) ?? []) {
      const set = this.byTopic.get(topic);
      if (set) {
        set.delete(id);
        if (set.size === 0) this.byTopic.delete(topic);
      }
    }

    this.topicsOf.delete(id);
    this.subscribers.delete(id);
  }

  get size(): number {
    return this.subscribers.size;
  }

  all(): StreamSubscriber[] {
    return Array.from(this.subscribers.values());
  }

  getByTopic(topic: string): StreamSubscriber[] {
    return [...(this.byTopic.get(topic) ?? [])].flatMap((id) => this.subscribers.get(id) ?? []);
  }

  topicSize(topic: string): number {
    return this.byTopic.get(topic)?.size ?? 0;
  }
}

/** The open SSE streams of this process, by topic. */
export const streamSubscriberManager = new StreamSubscriberManager();

/** Reports this process's open streams and their cap at every metric collection. Every service loads this module: the API alone calls it. */
export function registerStreamMetrics(): void {
  const meter = otel.meterProvider.getMeter('app-sync');
  meter
    .createObservableGauge('sync.streams.open', { description: 'Open event streams of this API process', unit: '{stream}' })
    .addCallback((result) => result.observe(streamSubscriberManager.size));
  meter
    .createObservableGauge('sync.streams.limit', { description: 'Open event streams one API process allows', unit: '{stream}' })
    .addCallback((result) => result.observe(appConfig.maxStreamsPerProcess));
}

/**
 * Updates the memberships that decide every read on a user's open streams in this process.
 * A write may apply it after its commit: the CDC delivery that follows applies it again and changes nothing.
 */
export function updateStreamMemberships(userId: string, removedIds: string[], added: MembershipBase[] = []): void {
  const replaced = new Set([...removedIds, ...added.map(({ id }) => id)]);
  for (const subscriber of streamSubscriberManager.getByTopic(userTopic(userId))) {
    subscriber.memberships = [...subscriber.memberships.filter(({ id }) => !replaced.has(id)), ...added];
  }
}

/** A reconnecting page cost the API about 7 ms of CPU on a laptop (catchup and its first requests): 15 ms apart left half a core free. */
const reconnectSpreadMsPerStream = 15;

/**
 * How wide streams that end together spread their reconnects, in ms.
 * @param streams - How many end; every open stream of this process by default.
 */
export const reconnectSpreadMs = (streams = streamSubscriberManager.size): number => streams * reconnectSpreadMsPerStream;

/** ~20ms of client jitter per open stream that hears of a change: 10 streams -> near-instant. */
const jitterMsPerSubscriber = 20;

/**
 * A jitter window for `audience` open streams, scaled by DB pool pressure and without a cap: a client spreads a fetch
 * over at most its background tier and paces a lane by a tenth of the window.
 * Identical across subscribers so a frame's body serializes once for all of them.
 */
export function jitterWindowFor(audience: number): number {
  if (audience <= 1) return 0;
  const pressure = Math.min(dbPoolPressure(), 2);
  return Math.round(audience * jitterMsPerSubscriber * (1 + pressure));
}
