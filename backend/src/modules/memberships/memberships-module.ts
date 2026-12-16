// review:unreviewed

import { appConfig, hierarchy } from 'shared';
import { defineBackendModule } from '#/lib/module';
import { onMutation } from '#/lib/mutation-bus';
import { channelIdColumnsOf } from '#/modules/memberships/helpers/membership-helpers';
import { membershipHandlers } from '#/modules/memberships/memberships-handlers';
import { endBroughtAlongMemberships } from '#/modules/memberships/memberships-queries';
import { memberAddedEmail, memberInviteEmail, memberInviteWithTokenEmail, systemInviteEmail } from '../../../emails';

defineBackendModule({
  name: 'memberships',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: `Endpoints for managing memberships, which represent one-to-one relationships between a
    user and a channel entity such as an organization. Each membership includes role information and
    status flags such as hidden or muted. Memberships can also reference parent entities to easily have a
    hierarchical context available. Routes under members address people by their user ID; routes under
    memberships address the row that holds a role and preferences by its own ID.`,
  routes: [{ path: '/tenants/:tenantId/organizations/:organizationId', app: membershipHandlers }],
  // Sent by the entities stream listeners: to the member, and with a version to the organization's readers.
  signals: [{ type: 'membership.changed', audiences: ['user', 'readers'] }],
  emails: [memberInviteEmail, memberInviteWithTokenEmail, memberAddedEmail, systemInviteEmail],
});

for (const channelType of appConfig.channelEntityTypes.filter((type) => hierarchy.getParent(type) !== null)) {
  onMutation(`${channelType}.deleted`, async (ctx, { before = [] }) => {
    const organizationIds = new Set(before.map((channel) => channelIdColumnsOf(channel).organizationId));
    for (const organizationId of organizationIds) await endBroughtAlongMemberships(ctx, { organizationId });
  });
}
