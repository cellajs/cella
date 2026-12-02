import type { ProductPageRoute } from '~/lib/entity-modules';
import type { QueryOrgContext } from '~/query/types';
import { getChannelPageRoute } from '~/utils/channel-route';

/** The id of the exports card in the organization's settings, and the hash a link to it carries. */
export const bundlesToolId = 'exports';

/** The organization's settings, scrolled to the exports card: where a creator finds their stored exports. */
export const bundlesPageRoute = ({ tenantId, organizationId }: QueryOrgContext): ProductPageRoute => {
  const { params } = getChannelPageRoute({ tenantId, organizationId, channelType: 'organization', channelId: organizationId });
  return { to: '/$tenantId/$organizationSlug/organization/settings', params, search: {}, hash: bundlesToolId };
};
