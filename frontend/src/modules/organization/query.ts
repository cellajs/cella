// review:unreviewed

import { infiniteQueryOptions, queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  type BatchCreateOrganizationsData,
  batchCreateOrganizations,
  batchDeleteOrganizations,
  getOrganization,
  type ListOrganizationsData,
  listOrganizations,
  type Organization,
  type PublishOrganizationData,
  type PublishOrganizationResponse,
  publishOrganization,
  type UpdateOrganizationData,
  updateOrganization,
} from 'sdk';
import { appConfig } from 'shared';
import type { ApiError } from '~/lib/api';
import type { ChannelReadParams } from '~/lib/entity-modules';
import { channelCreateOptions, channelUpdateOptions } from '~/modules/entities/channel-mutations';
import { organizationsSearchDefaults } from '~/modules/organization/search-params-schemas';
import type { EnrichedOrganization } from '~/modules/organization/types';
import { cacheUpdate } from '~/query/lists/cache-mutations';
import { createEntityKeys } from '~/query/lists/create-query-keys';
import { registerEntityQueryKeys } from '~/query/lists/entity-query-registry';
import type { PageRequest } from '~/query/lists/fetch-all-pages';
import { findInCache } from '~/query/lists/find-in-list-cache';
import { refetchOnMountForIncluded, tokenPaging } from '~/query/lists/infinite-query-options';
import { preserveIncluded } from '~/query/lists/preserve-included';
import type { ListFilters, ListPage, MutationData } from '~/query/types';
import { invalidateIfLastMutation } from '~/query/writes/mutation-queue';

type OrganizationFilters = ListFilters<NonNullable<ListOrganizationsData['query']>>;

const keys = createEntityKeys<OrganizationFilters>('organization');

registerEntityQueryKeys(keys);

export const findOrganizationByIdOrSlug = (idOrSlug: string, tenantId: string) =>
  findInCache<Organization>('organization', (org) => org.id === idOrSlug || (org.slug === idOrSlug && org.tenantId === tenantId));

export const readOrganization = ({ id, tenantId }: ChannelReadParams) => getOrganization({ path: { tenantId, organizationId: id } });

/** Keyed by id: the route resolves a slug on page load only. */
export const organizationQueryOptions = (id: string, tenantId: string) =>
  queryOptions({
    queryKey: keys.detail.byId(id),
    queryFn: async (): Promise<EnrichedOrganization> => getOrganization({ path: { tenantId, organizationId: id }, query: { include: 'counts' } }),
    structuralSharing: preserveIncluded,
    // Every tab mounts a reader of costly counts. The layout revalidates on entry; signals and catchup invalidate.
    refetchOnMount: false,
  });

export interface OrganizationsListParams extends OrganizationFilters {
  limit?: number;
}

/** Leaves out `include`: queries with and without counts share one list key. */
const withDefaults = ({
  q = organizationsSearchDefaults.q,
  orderBy = organizationsSearchDefaults.orderBy,
  memberUserId,
  excludeHidden,
  role,
}: OrganizationFilters) => ({ q, orderBy, memberUserId, excludeHidden, role });

// Cache enrichment adds the organization's slug to a channel below it.
const fetchOrganizationsPage = async (
  query: ReturnType<typeof withDefaults> & Pick<OrganizationFilters, 'include'>,
  page: PageRequest,
  signal?: AbortSignal,
): Promise<ListPage<EnrichedOrganization>> => listOrganizations({ query: { ...query, ...page }, signal });

export const organizationsListQueryOptions = ({ include, limit = appConfig.pageSizes.organizations, ...params }: OrganizationsListParams) => {
  const filters = withDefaults(params);

  return infiniteQueryOptions({
    queryKey: keys.list.filtered(filters),
    ...tokenPaging(limit, (page, signal) => fetchOrganizationsPage({ ...filters, include }, page, signal)),
    refetchOnMount: refetchOnMountForIncluded(include),
  });
};

/** The API creates the organization's tenant with it. */
export const useOrganizationCreateMutation = () =>
  useMutation(channelCreateOptions('organization', ({ body }: MutationData<BatchCreateOrganizationsData>) => batchCreateOrganizations({ body })));

export const useOrganizationUpdateMutation = () =>
  useMutation(channelUpdateOptions('organization', ({ path, body }: MutationData<UpdateOrganizationData>) => updateOrganization({ path, body })));

export const useOrganizationPublishMutation = () => {
  const queryClient = useQueryClient();
  const listKey = keys.list.base;

  return useMutation<PublishOrganizationResponse, ApiError, MutationData<PublishOrganizationData>>({
    mutationKey: [...keys.update, 'publish'],
    mutationFn: ({ path }) => publishOrganization({ path }),
    onSuccess: ({ organization }) => {
      cacheUpdate(listKey, [organization]);
      queryClient.setQueryData(keys.detail.byId(organization.id), organization);
    },
    onSettled: () => invalidateIfLastMutation(keys.all, listKey),
  });
};

/** Takes organizations of one tenant only. */
export const deleteOrganizations = (organizations: Organization[]) =>
  batchDeleteOrganizations({ path: { tenantId: organizations[0].tenantId }, body: { ids: organizations.map(({ id }) => id) } });
