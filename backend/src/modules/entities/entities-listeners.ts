// review:unreviewed

import { actionToVerb, activityActions, appConfig, type EntityType, hierarchy, type ResourceType, rowToCheck, rowToCheckFrom } from 'shared';
import { type ActivityEvent, activityBus, getEventRow } from '#/lib/activity-bus';
import { authEvents } from '#/modules/auth/core';
import { closeStreams } from '#/modules/entities/helpers/session-streams';
import { type Audience, toReaders, toUser } from '#/modules/entities/stream/audiences';
import { durableSignalsOf } from '#/modules/entities/stream/durable-signals';
import { sendOrHoldChange } from '#/modules/entities/stream/held-changes';
import { sendSignal } from '#/modules/entities/stream/send-signal';
import { streamSubscriberManager, updateStreamMemberships, userTopic } from '#/modules/entities/stream/subscriber-manager';
import { toMembershipBase } from '#/modules/memberships/helpers/select';
import { log } from '#/utils/logger';

for (const entityType of appConfig.productEntityTypes) {
  for (const action of ['created', 'updated', 'deleted'] as const) {
    activityBus.on(`${entityType}.${action}`, (event) => sendOrHoldChange(event));
  }
}

authEvents.on('session.revoked', async ({ userId, sessionIds, reason }) => {
  const ended = streamSubscriberManager
    .getByTopic(userTopic(userId))
    .filter((subscriber) => sessionIds === 'all' || sessionIds.includes(subscriber.sessionId));
  await closeStreams(ended.map((subscriber) => ({ subscriber, reason })));
});

for (const action of ['created', 'updated', 'deleted'] as const) {
  activityBus.on(`membership.${action}`, async (event) => {
    if (!event.organizationId) return;

    // Refresh subscriber memberships before sending the signal so subsequent read checks match current access.
    const membership = getEventRow(event, 'membership');
    if (!membership?.userId) return;
    updateStreamMemberships(membership.userId, [membership.id], action === 'deleted' ? [] : [toMembershipBase(membership)]);

    const { organizationId, requestId } = event;
    await sendSignal('membership.changed', toUser(membership.userId), { organizationId, subjectId: membership.id, requestId });
  });
}

// Live delivery for durable signals; types omitted from `signalCounters` were already emitted in this flush.
// Registered after membership listeners so subscriber memberships are current before checking access.
for (const table of [...appConfig.entityTypes, ...appConfig.resourceTypes]) {
  for (const action of activityActions) {
    const signals = durableSignalsOf(table, action);
    if (signals.length === 0) continue;
    activityBus.on(`${table}.${actionToVerb(action)}`, async (event) => {
      const { organizationId } = event;
      if (!organizationId) return;
      const organization = rowToCheckFrom('organization', {}, { id: organizationId });
      const channel = namedChannel(event, table);
      const counters = event.rows === null ? event.signalCounters : undefined;
      for (const { type, identifiesRow } of signals) {
        const counter = counters?.[type];
        if (counters && counter === undefined) continue;
        if (!identifiesRow) await sendSignal(type, toReaders(organization), { organizationId, counter });
        else if (channel) await sendSignal(type, channel.readers, { organizationId, subjectId: channel.id, counter });
      }
    });
  }
}

// Returns the channel id and its reader audience, or null for non-channel or malformed events.
function namedChannel(event: ActivityEvent, table: EntityType | ResourceType): { id: string; readers: Audience } | null {
  if (event.rows !== null || !hierarchy.isChannel(table)) return null;
  const channel = getEventRow(event, table);
  if (!channel) return null;
  try {
    return { id: channel.id, readers: toReaders(rowToCheck(table, channel)) };
  } catch {
    log.error('Malformed channel event: missing ancestor id', { entityType: table, subjectId: channel.id });
    return null;
  }
}
