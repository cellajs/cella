// review status:unreviewed

import { actionToVerb, activityActions, appConfig, type EntityType, hierarchy, type ResourceType, rowToCheck, rowToCheckFrom } from 'shared';
import { type ActivityEvent, activityBus, getEventRow } from '#/lib/activity-bus';
import { authEvents } from '#/modules/auth/core';
import { closeStreams } from '#/modules/entities/helpers/session-streams';
import { type Audience, toReaders, toUser } from '#/modules/entities/stream/audiences';
import { bundleChange } from '#/modules/entities/stream/change-bundles';
import { sendSignal } from '#/modules/entities/stream/send-signal';
import { streamSubscriberManager, updateStreamMemberships, userTopic } from '#/modules/entities/stream/subscriber-manager';
import { versionedSignalsOf } from '#/modules/entities/stream/versioned-signals';
import { toMembershipBase } from '#/modules/memberships/helpers/select';
import { log } from '#/utils/logger';

for (const entityType of appConfig.productEntityTypes) {
  for (const action of ['created', 'updated', 'deleted'] as const) {
    activityBus.on(`${entityType}.${action}`, (event) => bundleChange(event));
  }
}

// The close reason tells the client whether to reconnect.
authEvents.on('session.revoked', async ({ userId, sessionIds, reason }) => {
  const ended = streamSubscriberManager
    .getByTopic(userTopic(userId))
    .filter((subscriber) => sessionIds === 'all' || sessionIds.includes(subscriber.sessionId));
  await closeStreams(ended.map((subscriber) => ({ subscriber, reason })));
});

for (const action of ['created', 'updated', 'deleted'] as const) {
  activityBus.on(`membership.${action}`, async (event) => {
    if (!event.organizationId) return;

    // Refresh subscriber memberships before any signal so every later read decision mirrors live API access.
    const membership = getEventRow(event, 'membership');
    if (!membership?.userId) return;
    updateStreamMemberships(membership.userId, [membership.id], action === 'deleted' ? [] : [toMembershipBase(membership)]);

    const { organizationId, requestId } = event;
    await sendSignal('membership.changed', toUser(membership.userId), { organizationId, subjectId: membership.id, requestId });
  });
}

// Live half of versioned signals; a type absent from `signalVersions` went out with another change of its flush.
// Registered after the membership listeners: a reader's memberships are current when its signal is decided.
for (const table of [...appConfig.entityTypes, ...appConfig.resourceTypes]) {
  for (const action of activityActions) {
    const signals = versionedSignalsOf(table, action);
    if (signals.length === 0) continue;
    activityBus.on(`${table}.${actionToVerb(action)}`, async (event) => {
      const { organizationId } = event;
      if (!organizationId) return;
      const organization = rowToCheckFrom('organization', {}, { id: organizationId });
      const channel = namedChannel(event, table);
      const versions = event.rows === null ? event.signalVersions : undefined;
      for (const { type, namesRow } of signals) {
        const version = versions?.[type];
        if (versions && version === undefined) continue;
        if (!namesRow) await sendSignal(type, toReaders(organization), { organizationId, version });
        else if (channel) await sendSignal(type, channel.readers, { organizationId, subjectId: channel.id, version });
      }
    });
  }
}

/** The event's channel row and its readers, who alone may learn of it; null for any other or malformed row. */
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
