import { appConfig, hierarchy } from 'shared';
import { activityBus, getEventData } from '#/lib/activity-bus';
import { endBroughtAlongMemberships } from '#/modules/memberships/operations/end-brought-along-memberships';
import { log } from '#/utils/logger';

// Runs from the CDC stream, after the commit: of two removals committed together, the later check sees both.
const endBroughtAlong = async (organizationId: string, userIds: string[]) => {
  try {
    await endBroughtAlongMemberships({ organizationId, userIds });
  } catch (error) {
    log.error('Ending brought-along memberships failed', { error, organizationId, userIds });
  }
};

activityBus.on('membership.deleted', async (event) => {
  const membership = getEventData(event, 'membership');
  if (!membership || membership.channelType === 'organization') return;
  await endBroughtAlong(membership.organizationId, [membership.userId]);
});

// Memberships deleted with their channel send no event of their own: the channel's event names their users.
for (const channelType of appConfig.channelEntityTypes.filter((type) => hierarchy.getParent(type) !== null)) {
  activityBus.on(`${channelType}.deleted`, async (event) => {
    if (!event.organizationId || !event.formerMemberIds?.length) return;
    await endBroughtAlong(event.organizationId, event.formerMemberIds);
  });
}
