// review status:unreviewed

import { type ChannelEntityType, isSwitchOn } from 'shared';
import { attachmentsCanonicalOptions } from '~/modules/attachment/query';
import { bundlesCanonicalOptions, mayCreateBundleIn } from '~/modules/bundle/query';
import { membersListQueryOptions } from '~/modules/memberships/query';
import type { BackgroundFillParams, BackgroundFillQuery } from '~/query/sync/background-fill';

/**
 * The queries the background fill warms when a user opens an entity, per target entity type. App-owned
 * (pinned by its name): which lists are worth prefetching is a product decision, so
 * this stays a hand-written switch. A channel's own menu and search queries live on its module, as
 * `channel.listQuery`.
 *
 * Pure mapping: React Query owns staleness.
 */
export const backgroundFillQueries = ({ targetEntityId, targetEntityType, tenantId, currentOrganizationId }: BackgroundFillParams) => {
  const syncQueries: BackgroundFillQuery[] = [];

  const memberListLimit = 200;
  const queryOrganizationId = targetEntityType === 'organization' ? targetEntityId : currentOrganizationId;

  const addMembersQuery = (channelType: ChannelEntityType) => {
    syncQueries.push(
      membersListQueryOptions({
        channelId: targetEntityId,
        tenantId,
        organizationId: queryOrganizationId,
        channelType,
        limit: memberListLimit,
      }),
    );
  };

  switch (targetEntityType) {
    case 'organization': {
      addMembersQuery('organization');
      // A list route of a product that is switched off answers 404.
      if (isSwitchOn({ product: 'attachment' })) syncQueries.push(attachmentsCanonicalOptions({ tenantId, organizationId: targetEntityId }));
      // A viewer who may not create bundles reads an empty list: the request is left out
      if (isSwitchOn({ product: 'bundle' }) && mayCreateBundleIn(targetEntityId)) {
        syncQueries.push(bundlesCanonicalOptions({ tenantId, organizationId: targetEntityId }));
      }
      break;
    }

    default:
      break;
  }

  return syncQueries;
};
