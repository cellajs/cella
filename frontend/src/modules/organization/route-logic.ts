// review:unreviewed

import { getOrganization } from 'sdk';
import { guardChannelTabs } from '~/modules/entities/use-channel-tab-options';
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

interface OrganizationTabsBeforeLoadArgs {
  context: OrganizationRouteContext;
  matches: readonly { routeId: string; fullPath: string; params: unknown }[];
}

export const organizationTabsBeforeLoad = async ({ context, matches }: OrganizationTabsBeforeLoadArgs): Promise<void> => {
  const options = organizationQueryOptions(context.organizationId, context.tenantId);
  const organization = await queryClient.query({ ...options, staleTime: 'static' });
  await guardChannelTabs(matches, '/_app/$tenantId/$organizationSlug/organization', organization);
};
