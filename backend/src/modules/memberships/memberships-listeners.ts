import { appConfig, hierarchy } from 'shared';
import { activityBus, getEventData } from '#/lib/activity-bus';
import { endLoneOrganizationMemberships } from '#/modules/memberships/operations/end-lone-organization-memberships';
import { log } from '#/utils/logger';

// Off the CDC stream, after the commit: of two removals that commit together, the later check sees both.
const endLoneMemberships = async (organizationId: string, userIds: string[]) => {
  try {
    await endLoneOrganizationMemberships({ organizationId, userIds });
  } catch (error) {
    log.error('Ending lone organization memberships failed', { error, organizationId, userIds });
  }
};

activityBus.on('membership.deleted', async (event) => {
  const membership = getEventData(event, 'membership');
  if (!membership || membership.channelType === 'organization') return;
  await endLoneMemberships(membership.organizationId, [membership.userId]);
});

// The memberships a channel's delete takes along send no event: the channel's own names their users.
for (const channelType of appConfig.channelEntityTypes.filter((type) => hierarchy.getParent(type) !== null)) {
  activityBus.on(`${channelType}.deleted`, async (event) => {
    if (!event.organizationId || !event.formerMemberIds?.length) return;
    await endLoneMemberships(event.organizationId, event.formerMemberIds);
  });
}
