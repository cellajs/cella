// review:unreviewed

import { getOrganization } from 'sdk';
import { channelSlotConfig } from '~/lib/placements';
import { guardNavTabs } from '~/modules/common/page/tab-routes';
import { loadChannelTabActions } from '~/modules/entities/use-channel-tab-options';
import { findOrganizationByIdOrSlug, organizationQueryOptions } from '~/modules/organization/query';
import { resolveChannelBySlug } from '~/query/lists/resolve-channel-by-slug';
import { queryClient } from '~/query/query-client';
import type { RouteCause } from '~/routes/-router-instance';

interface OrganizationRouteContext {
  organizationId: string;
  tenantId: string;
}

interface OrganizationLayoutBeforeLoadArgs {
  params: { tenantId: string; organizationSlug: string };
  cause: RouteCause;
}

export const organizationLayoutBeforeLoad = async ({ params, cause }: OrganizationLayoutBeforeLoadArgs): Promise<OrganizationRouteContext> => {
  const { tenantId, organizationSlug } = params;

  const organization = await resolveChannelBySlug({
    params,
    slugParam: 'organizationSlug',
    tenantId,
    findInCache: findOrganizationByIdOrSlug,
    detailQueryOptions: (id) => organizationQueryOptions(id, tenantId),
    fetchBySlug: () => getOrganization({ path: { tenantId, organizationId: organizationSlug }, query: { slug: true, include: 'counts' } }),
    // Preloads and in-route param changes reuse a stale organization; a fresh entry revalidates it
    cause,
  });

  return { organizationId: organization.id, tenantId };
};

/** Reads the query cache, which a rename updates. */
export const cachedOrganizationName = ({ organizationId, tenantId }: OrganizationRouteContext) =>
  queryClient.getQueryData(organizationQueryOptions(organizationId, tenantId).queryKey)?.name;

interface OrganizationTabsBeforeLoadArgs {
  context: OrganizationRouteContext;
  matches: readonly { routeId: string; fullPath: string; params: unknown }[];
}

export const organizationTabsBeforeLoad = async ({ context, matches }: OrganizationTabsBeforeLoadArgs): Promise<void> => {
  const options = organizationQueryOptions(context.organizationId, context.tenantId);
  const organization = await queryClient.query({ ...options, staleTime: 'static' });
  guardNavTabs(matches, '/_app/$tenantId/$organizationSlug/organization', {
    slotConfig: channelSlotConfig(organization, 'organization.tabs'),
    allowedActions: await loadChannelTabActions(organization),
  });
};
