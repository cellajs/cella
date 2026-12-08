import { getOrganization } from 'sdk';
import { channelSlotConfig } from '~/lib/placements';
import { guardNavTabs } from '~/modules/common/page/tab-nav';
import { loadChannelTabGrants } from '~/modules/entities/use-channel-tab-options';
import { findOrganizationByIdOrSlug, organizationQueryOptions } from '~/modules/organization/query';
import { resolveChannelBySlug } from '~/query/lists/resolve-channel-by-slug';
import { queryClient } from '~/query/query-client';

type OrganizationRouteContext = { organizationId: string; tenantId: string };

type OrganizationLayoutBeforeLoadArgs = { params: { tenantId: string; organizationSlug: string }; cause: 'preload' | 'enter' | 'stay' };

/** Loads and authorizes the organization into the query cache and puts its ids in the route context. */
export const organizationLayoutBeforeLoad = async ({ params, cause }: OrganizationLayoutBeforeLoadArgs): Promise<OrganizationRouteContext> => {
  // Revalidate a stale organization on fresh entry only; preloads and in-route param changes reuse the cache.
  const shouldRevalidate = cause === 'enter';

  const { tenantId, organizationSlug } = params;

  const organization = await resolveChannelBySlug({
    idOrSlug: organizationSlug,
    tenantId,
    findInCache: findOrganizationByIdOrSlug,
    detailQueryOptions: (id) => organizationQueryOptions(id, tenantId),
    fetchBySlug: () => getOrganization({ path: { tenantId, organizationId: organizationSlug }, query: { slug: true, include: 'counts' } }),
    readRequiresOnline: false,
    revalidateIfStale: shouldRevalidate,
    params,
    buildSlugOverrides: (entity) => ({ tenantId, organizationSlug: entity.slug }),
  });

  return { organizationId: organization.id, tenantId };
};

/** The organization's name for a route `head`, read from the query cache that a rename updates. */
export const cachedOrganizationName = ({ organizationId, tenantId }: OrganizationRouteContext) =>
  queryClient.getQueryData(organizationQueryOptions(organizationId, tenantId).queryKey)?.name;

type OrganizationTabsBeforeLoadArgs = {
  context: OrganizationRouteContext;
  matches: readonly { routeId: string; fullPath: string; params: unknown }[];
};

/** Opens the first tab the organization's bar resolves and forwards away from disabled tabs and the ones the user's grants lack. */
export const organizationTabsBeforeLoad = async ({ context, matches }: OrganizationTabsBeforeLoadArgs): Promise<void> => {
  const options = organizationQueryOptions(context.organizationId, context.tenantId);
  const organization = await queryClient.query({ ...options, staleTime: 'static' });
  guardNavTabs(matches, '/_app/$tenantId/$organizationSlug/organization', {
    slotConfig: channelSlotConfig(organization, 'organization.tabs'),
    grants: await loadChannelTabGrants(organization),
  });
};
