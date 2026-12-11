// review status:unreviewed

import { appConfig, hierarchy } from 'shared';
import { activityBus, getEventRow } from '#/lib/activity-bus';
import { endBroughtAlongMemberships } from '#/modules/memberships/operations/end-brought-along-memberships';
import { log } from '#/utils/logger';

// Runs from the CDC stream, after the commit: of two removals committed together, the later check sees both.
const endBroughtAlong = async (organizationId: string, userIds?: string[]) => {
  try {
    await endBroughtAlongMemberships({ organizationId, userIds });
  } catch (error) {
    log.error('Ending brought-along memberships failed', { error, organizationId, userIds });
  }
};

activityBus.on('membership.deleted', async (event) => {
  const membership = getEventRow(event, 'membership');
  if (!membership || membership.channelType === 'organization') return;
  await endBroughtAlong(membership.organizationId, [membership.userId]);
});

/** The organizations a check reads now, each with whether a channel's delete arrived since its read. */
const runningChecks = new Map<string, { again: boolean }>();

// One check per organization at a time: of channels deleted together, each delete would end the same people.
const endBroughtAlongInOrganization = async (organizationId: string) => {
  const running = runningChecks.get(organizationId);
  if (running) {
    running.again = true;
    return;
  }
  const check = { again: true };
  runningChecks.set(organizationId, check);
  while (check.again) {
    check.again = false;
    await endBroughtAlong(organizationId);
  }
  runningChecks.delete(organizationId);
};

// The memberships a channel's delete takes along send no event, and its own names nobody: the organization's rows tell.
for (const channelType of appConfig.channelEntityTypes.filter((type) => hierarchy.getParent(type) !== null)) {
  activityBus.on(`${channelType}.deleted`, async (event) => {
    if (event.organizationId) await endBroughtAlongInOrganization(event.organizationId);
  });
}
