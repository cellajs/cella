import { appConfig } from 'shared';
import { defineFrontendModule } from '~/lib/module';
import * as membershipOps from '~/query/realtime/membership-ops';
import { streamManager } from '~/query/realtime/stream-manager';
import { syncStore } from '~/query/realtime/sync-store';

defineFrontendModule({
  name: 'memberships',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: 'UI for managing user memberships in channels.',
  signals: {
    'membership.changed': ({ organizationId, subjectId }) => {
      // The stream has no registration for this organization yet: a reconnect adds it.
      if (subjectId && organizationId && !syncStore.getState().orgs[organizationId]) streamManager.reconnect();
      // An echo of the user's own write: its answer is cached, and the organization's signal refreshes the counts.
      if (subjectId && membershipOps.isOwnMembershipEcho(subjectId)) return;

      // A signal without a subject covers the whole organization: its member lists and the counts on its channels.
      membershipOps.invalidateMemberQueries(organizationId);
      membershipOps.invalidateChannelDetails(organizationId);
      if (!subjectId) return;

      // With a subject, the membership is the user's own: their channel lists, memberships and permissions refresh.
      for (const channelType of appConfig.channelEntityTypes) membershipOps.invalidateChannelList(channelType);
      membershipOps.invalidateMemberships();
    },
  },
});
