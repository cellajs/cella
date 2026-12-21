// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import { membershipHandlers } from '#/modules/memberships/memberships-handlers';
import { memberAddedEmail, memberInviteEmail, memberInviteWithTokenEmail, systemInviteEmail } from '../../../emails';

defineBackendModule({
  name: 'memberships',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: `Endpoints for managing user memberships in organizations and other channel entities, including roles,
    hierarchical context, and preferences such as hidden or muted state. Member routes address users by user ID, while
    membership routes address membership records by their own ID.`,
  routes: [{ path: '/tenants/:tenantId/organizations/:organizationId', app: membershipHandlers }],
  // Sent by the entities stream listeners: to the member, and with a counter to the organization's readers.
  signals: [{ type: 'membership.changed', audiences: ['user', 'readers'] }],
  emails: [memberInviteEmail, memberInviteWithTokenEmail, memberAddedEmail, systemInviteEmail],
});
