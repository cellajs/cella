// review:unreviewed

import { hierarchy } from 'shared';
import { defineFrontendModule } from '~/lib/module';
import { invalidateChannelDetails, invalidateChannelList } from '~/modules/entities/channel-caches';
import { invalidateMemberships, refetchMemberships } from '~/modules/me/memberships-cache';
import { invalidateMemberQueries, isReturnedEcho, refreshMembersAtSlot } from '~/modules/memberships/member-refresh';
import { streamManager } from '~/query/sync/stream-manager';
import { noteRoles } from '~/query/sync/sync-cursor';
import { syncStore } from '~/query/sync/sync-store';

defineFrontendModule({
  name: 'memberships',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: 'UI for managing user memberships in channels.',
  signals: {
    'membership.changed': ({ organizationId, subjectId, channelId, requestId, jitterWindow }) => {
      // The user joined: the stream has no registration for this organization yet, and a reconnect adds it.
      if (subjectId && organizationId && !syncStore.getState().orgs[organizationId]) streamManager.reconnect();
      // The echo of a write whose response this tab put in the cache; the signal about the channel refreshes the counts.
      if (subjectId && isReturnedEcho(subjectId, requestId)) return;

      // Without a subject it goes to everyone who sees a channel's members, or it was missed: each reads at its own moment.
      if (!subjectId) return refreshMembersAtSlot({ organizationId, channelId, jitterWindow });

      // With a subject, the membership is the user's own: member lists, channels, memberships and permissions refresh.
      invalidateMemberQueries(organizationId);
      invalidateChannelDetails(organizationId, 'active');
      for (const channelType of hierarchy.channelTypes) invalidateChannelList(channelType);
      if (!organizationId) return invalidateMemberships();
      // Only a role change alters the rows this user reads: an order, a mute or an archive keeps them as they are.
      refetchMemberships().then(noteRoles, (error) => console.debug('[Memberships] Read failed, the next catchup compares the roles:', error));
    },
  },
});
