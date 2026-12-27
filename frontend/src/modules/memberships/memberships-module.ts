// review:unreviewed

import { appConfig } from 'shared';
import { defineFrontendModule } from '~/lib/module';
import { invalidateChannelDetails, invalidateChannelList } from '~/modules/entities/channel-caches';
import { invalidateMemberships, refetchMemberships } from '~/modules/me/memberships-cache';
import { invalidateMemberQueries, isReturnedEcho } from '~/modules/memberships/member-refresh';
import { streamManager } from '~/query/sync/stream-manager';
import { noteRoles } from '~/query/sync/sync-cursor';
import { syncStore } from '~/query/sync/sync-store';

/** Registers a joined organization on the stream, unless the user left the app while the memberships were fetched. */
function reconnectOpenStream(): void {
  if (streamManager.store.getState().status !== 'disconnected') streamManager.reconnect();
}

defineFrontendModule({
  name: 'memberships',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: 'UI for managing user memberships in channels.',
  signals: {
    'membership.changed': ({ organizationId, subjectId, requestId }) => {
      // The stream has no registration for this organization yet: a reconnect adds it.
      const joined = subjectId && organizationId && !syncStore.getState().orgs[organizationId];
      // The echo of a write whose response this tab put in the cache; the organization's signal refreshes the counts.
      if (subjectId && isReturnedEcho(subjectId, requestId)) {
        if (joined) reconnectOpenStream();
        return;
      }

      // A signal without a subject covers the whole organization: its member lists and the counts on its channels.
      invalidateMemberQueries(organizationId);
      invalidateChannelDetails(organizationId, 'active');
      if (!subjectId) return;

      // With a subject, the membership is the user's own: their channel lists, memberships and permissions refresh.
      for (const channelType of appConfig.channelEntityTypes) invalidateChannelList(channelType);
      if (!organizationId) return invalidateMemberships();
      refetchMemberships()
        // The cached memberships must hold a joined organization first: catchup declares its lanes from them.
        .finally(() => joined && reconnectOpenStream())
        // Only a role change alters the rows this user reads: an order, a mute or an archive keeps them as they are.
        .then(noteRoles, (error) => console.debug('[Memberships] Read failed, the next catchup compares the roles:', error));
    },
  },
});
