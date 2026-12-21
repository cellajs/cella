// review:unreviewed

import { backgroundTierMs } from 'shared/sync/sync-pace';
import { dbPoolPressure } from '#/db/db';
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
}

/** The open SSE streams of this process, by topic. */
export const streamSubscriberManager = new StreamSubscriberManager();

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

/** ~20ms of client jitter per online org subscriber: 10 users -> near-instant, 1500 -> cap. */
const jitterMsPerSubscriber = 20;
/** Capped at the background tier maximum so delayed fetches never pile up at the tier boundary. */
const maxJitterWindowMs = backgroundTierMs.max;

/**
 * Computes a jitter window scaled by online org subscribers and DB pool pressure.
 * Identical across subscribers so a change event's body serializes once for all of them.
 */
export function computeJitterWindow(organizationId: string): number {
  const audience = streamSubscriberManager.getByTopic(organizationTopic(organizationId)).length;
  if (audience <= 1) return 0;
  const pressure = Math.min(dbPoolPressure(), 2);
  return Math.min(Math.round(audience * jitterMsPerSubscriber * (1 + pressure)), maxJitterWindowMs);
}
