// review status:unreviewed

import type { ProductPageRoute } from '~/lib/entity-modules';
import type { QueryOrgContext } from '~/query/types';
import { getChannelPageRoute } from '~/utils/channel-route';

/** The exports card's tool id, also the hash of a link to the card. */
export const bundlesToolId = 'exports';

export const bundlesPageRoute = ({ tenantId, organizationId }: QueryOrgContext): ProductPageRoute => {
  const { params } = getChannelPageRoute({ tenantId, organizationId, channelType: 'organization', channelId: organizationId });
  return { to: '/$tenantId/$organizationSlug/organization/settings', params, search: {}, hash: bundlesToolId };
};
