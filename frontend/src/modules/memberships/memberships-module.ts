import { appConfig } from 'shared';
import { defineFrontendModule } from '~/lib/module';
import { invalidateChannelDetails, invalidateChannelList } from '~/modules/entities/channel-caches';
import { invalidateMemberships, refetchMembershipRoles } from '~/modules/me/memberships-cache';
import { invalidateMemberQueries, isAnsweredEcho } from '~/modules/memberships/member-refresh';
import { getEntityQueryKeys, getRegisteredProductEntityTypes } from '~/query/lists/entity-query-registry';
import { invalidateEntityListForOrg } from '~/query/sync/cache-ops';
import { streamManager } from '~/query/sync/stream-manager';
import { syncStore } from '~/query/sync/sync-store';

defineFrontendModule({
  name: 'memberships',
  owner: 'cella',
  scope: ['frontend', 'backend'],
  description: 'UI for managing user memberships in channels.',
  signals: {
    'membership.changed': ({ organizationId, subjectId, requestId }) => {
      // A membership in an organization the stream never registered on: reconnect to register there.
      if (subjectId && organizationId && !syncStore.getState().orgs[organizationId]) streamManager.reconnect();
      // The echo of a write whose answer this tab put in the cache; the organization's signal refreshes the counts.
      if (subjectId && isAnsweredEcho(subjectId, requestId)) return;

      // Without a subject the signal is about the organization's memberships as a whole: its member lists and the counts on its channels.
      invalidateMemberQueries(organizationId);
      invalidateChannelDetails(organizationId);
      if (!subjectId) return;

      // One of the user's own memberships: its channel lists, its memberships and the permissions they grant.
      for (const channelType of appConfig.channelEntityTypes) invalidateChannelList(channelType);
      if (!organizationId) return invalidateMemberships();
      // An order, a mute or an archive leaves the rows this user reads as they are. A role widens or narrows them, and a
      // feed that spans homes holds the rows of the reach it was read with.
      void refetchMembershipRoles(organizationId).then((organizationIds) => {
        for (const changedOrganizationId of organizationIds) {
          for (const productType of getRegisteredProductEntityTypes()) {
            invalidateEntityListForOrg(getEntityQueryKeys(productType), changedOrganizationId, 'active');
          }
        }
      });
    },
  },
});
