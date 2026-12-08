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
import { appConfig, type TenantKind } from 'shared';
import type { ApiError } from '~/lib/api';
import type { ChannelReadParams } from '~/lib/entity-modules';
import { channelCreateOptions, channelUpdateOptions } from '~/modules/entities/channel-mutations';
import { organizationsSearchDefaults } from '~/modules/organization/search-params-schemas';
import type { EnrichedOrganization } from '~/modules/organization/types';
import { tenantKindsParam } from '~/modules/tenants/query';
import { cacheUpdate } from '~/query/basic/cache-mutations';
import { createEntityKeys } from '~/query/basic/create-query-keys';
import { registerEntityQueryKeys } from '~/query/basic/entity-query-registry';
import type { PageRequest } from '~/query/basic/fetch-all-pages';
import { createCacheFinder } from '~/query/basic/find-in-list-cache';
import { pageQuery, refetchOnMountForIncluded, tokenPaging } from '~/query/basic/infinite-query-options';
import { invalidateIfLastMutation } from '~/query/basic/invalidation-helpers';
import { preserveIncluded } from '~/query/basic/preserve-included';
import type { ListFilters, MutationData, QueryData } from '~/query/types';

/** The list's filters as a route holds them: the tenant kinds as a list, which the request joins with commas. */
type OrganizationFilters = Omit<ListFilters<NonNullable<ListOrganizationsData['query']>>, 'kind'> & { kind?: TenantKind[] };

const keys = createEntityKeys<OrganizationFilters>('organization');

registerEntityQueryKeys('organization', keys);

const findOrganizationInCache = createCacheFinder<Organization>('organization');

/** Find an organization in cache by id or slug. Slug matches are scoped to the given tenant. */
export const findOrganizationByIdOrSlug = (idOrSlug: string, tenantId: string) =>
  findOrganizationInCache((org) => org.id === idOrSlug || (org.slug === idOrSlug && org.tenantId === tenantId));

/** One organization's row, read past the cache. */
export const readOrganization = ({ id, tenantId }: ChannelReadParams) => getOrganization({ path: { tenantId, organizationId: id } });

/** Detail query by id: the route resolves a slug only on page load (route-logic.ts), so every later query passes the id. */
export const organizationQueryOptions = (id: string, tenantId: string) =>
  queryOptions({
    queryKey: keys.detail.byId(id),
    queryFn: async (): Promise<EnrichedOrganization> => getOrganization({ path: { tenantId, organizationId: id }, query: { include: 'counts' } }),
    structuralSharing: preserveIncluded,
    // Each tab mounts a reader, and the counts are costly: the layout revalidates on entry, and signals and catchup invalidate.
    refetchOnMount: false,
  });

type OrganizationsListParams = OrganizationFilters & { limit?: number };

/** Search filters with the API defaults filled in; `include` is left out, so queries with and without counts share one list key. */
const withDefaults = ({
  q = organizationsSearchDefaults.q,
  orderBy = organizationsSearchDefaults.orderBy,
  memberUserId,
  excludeHidden,
  role,
  kind = [],
}: OrganizationFilters) => ({ q, orderBy, memberUserId, excludeHidden, role, kind });

// Cache enrichment adds the ancestor slugs.
const fetchOrganizationsPage = async (
  { kind, ...query }: ReturnType<typeof withDefaults> & Pick<OrganizationFilters, 'include'>,
  page: PageRequest,
  signal?: AbortSignal,
): Promise<QueryData<EnrichedOrganization>> => listOrganizations({ query: { ...query, kind: tenantKindsParam(kind), ...page }, signal });

export const organizationsListQueryOptions = ({ include, limit = appConfig.pageSizes.organizations, ...params }: OrganizationsListParams) => {
  const filters = withDefaults(params);

  return infiniteQueryOptions({
    queryKey: keys.list.filtered(filters),
    ...tokenPaging((pageToken, signal) => fetchOrganizationsPage({ ...filters, include }, pageQuery(limit, pageToken), signal)),
    refetchOnMount: refetchOnMountForIncluded(include),
  });
};

/** A tenant without a free slot is refused with a 403: an empty answer to a single create means its slug is taken. */
export const useOrganizationCreateMutation = () => {
  const queryClient = useQueryClient();
  return useMutation(
    channelCreateOptions(queryClient, 'organization', ({ path, body }: MutationData<BatchCreateOrganizationsData>) =>
      batchCreateOrganizations({ path, body }),
    ),
  );
};

export const useOrganizationUpdateMutation = () => {
  const queryClient = useQueryClient();
  return useMutation(
    channelUpdateOptions(queryClient, 'organization', ({ path, body }: MutationData<UpdateOrganizationData>) => updateOrganization({ path, body })),
  );
};

/** Publishes a draft organization; the response also says how many held invitations went out. */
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
    onSettled: () => invalidateIfLastMutation(queryClient, keys.all, listKey),
  });
};

/** Deletes organizations of one tenant. */
export const deleteOrganizations = (organizations: Organization[]) =>
  batchDeleteOrganizations({ path: { tenantId: organizations[0].tenantId }, body: { ids: organizations.map(({ id }) => id) } });

/** A page of organizations for a table export. Bypasses cache; rows carry their counts. */
export const fetchOrganizationsForExport = ({ q, orderBy }: Pick<OrganizationFilters, 'q' | 'orderBy'>, page: PageRequest) =>
  fetchOrganizationsPage({ ...withDefaults({ q, orderBy }), include: 'counts' }, page);
