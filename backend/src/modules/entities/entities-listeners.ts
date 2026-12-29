// review:unreviewed

import {
  actionToVerb,
  activityActions,
  appConfig,
  type EntityType,
  hierarchy,
  peopleToCheck,
  type ResourceType,
  rowToCheck,
  rowToCheckFrom,
} from 'shared';
import { type ActivityEvent, activityBus, getEventRow } from '#/lib/activity-bus';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { authEvents } from '#/modules/auth/core';
import { closeStreams } from '#/modules/entities/helpers/session-streams';
import { closeStaleStreams } from '#/modules/entities/operations/stream-session-recheck';
import { type Audience, toReaders, toUser } from '#/modules/entities/stream/audiences';
import { durableSignalsOf } from '#/modules/entities/stream/durable-signals';
import { sendOrHoldChange } from '#/modules/entities/stream/held-changes';
import { sendSignal } from '#/modules/entities/stream/send-signal';
import { organizationTopic, streamSubscriberManager, updateStreamMemberships, userTopic } from '#/modules/entities/stream/subscriber-manager';
import { toMembershipBase } from '#/modules/memberships/helpers/select';
import { memberSettingKeys } from '#/modules/memberships/memberships-schema';
import { log } from '#/utils/logger';

for (const entityType of hierarchy.productTypes) {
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

// A tenant change another process wrote ends the streams its status or sign-in rules no longer admit.
// The writing process closed them itself: a stream reconnected since passes the recheck.
for (const action of ['updated', 'deleted'] as const) {
  activityBus.on(`tenant.${action}`, ({ organizationId }) => {
    if (!organizationId) return;
    invalidateCache.tenant(organizationId);
    // The recheck of every minute repeats a failed one.
    closeStaleStreams(streamSubscriberManager.getByTopic(organizationTopic(organizationId))).catch((error) =>
      log.error('Stream recheck after a tenant change failed', { error, organizationId }),
    );
  });
}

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

// Live delivery for durable signals: a change sends every signal its table declares, since a handler may run twice.
// Registered after membership listeners so subscriber memberships are current before checking access.
for (const table of [...hierarchy.allTypes, ...appConfig.resourceTypes]) {
  for (const action of activityActions) {
    const signals = durableSignalsOf(table, action);
    if (signals.length === 0) continue;
    activityBus.on(`${table}.${actionToVerb(action)}`, async (event) => {
      const { organizationId } = event;
      if (!organizationId) return;
      const organization = rowToCheckFrom('organization', {}, { id: organizationId });
      const channel = namedChannel(event, table);
      const people = peopleChannel(event, table);
      for (const { type, identifiesRow, identifiesChannel } of signals) {
        if (identifiesChannel) {
          if (people) await sendSignal(type, people.readers, { organizationId, channelId: people.id });
        } else if (!identifiesRow) await sendSignal(type, toReaders(organization), { organizationId });
        else if (channel) await sendSignal(type, channel.readers, { organizationId, subjectId: channel.id });
      }
    });
  }
}

/** Fields of a membership no other member is shown: its member's own settings and the stamps their write moves. */
const ownSettingFields = new Set<string>([...memberSettingKeys, 'updatedAt', 'updatedBy']);

// Returns the channel a membership or invitation is in and who may read its people, or null when no one else sees the change.
function peopleChannel(event: ActivityEvent, table: EntityType | ResourceType): { id: string; readers: Audience } | null {
  if (event.rows !== null || (table !== 'membership' && table !== 'invitation')) return null;
  const row = getEventRow(event, table);
  if (!row) return null;
  const { action, changedFields } = event;
  if (table === 'membership' && action === 'update' && changedFields?.length && changedFields.every((field) => ownSettingFields.has(field))) {
    return null;
  }
  try {
    return { id: row.channelId, readers: toReaders(peopleToCheck(row.channelType, { ...row, id: row.channelId })) };
  } catch {
    log.error('Malformed membership event: missing ancestor id', { resourceType: table, subjectId: row.id });
    return null;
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
