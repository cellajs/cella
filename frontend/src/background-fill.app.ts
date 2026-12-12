// review:flipvanhaaren status:reviewed (2026-12-12, 972bda62)

import type { ChannelEntityType } from 'shared';
import { attachmentsCanonicalOptions } from '~/modules/attachment/query';
import { membersListQueryOptions } from '~/modules/memberships/query';
import type { BackgroundFillParams, BackgroundFillQuery } from '~/query/sync/background-fill';

/**
 * Set the background fill queries for the current route, so that the app can prefetch them in the background.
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
      syncQueries.push(attachmentsCanonicalOptions({ tenantId, organizationId: targetEntityId }));
      break;
    }

    default:
      break;
  }

  return syncQueries;
};
