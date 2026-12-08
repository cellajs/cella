import { useSuspenseQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { organizationQueryOptions } from '~/modules/organization/query';

const orgRouteApi = getRouteApi('/_app/$tenantId/$organizationSlug/organization');

/** The organization whose page a route component renders, as the layout's `beforeLoad` cached it. */
export function useRouteOrganization() {
  // Route context is rebuilt on every navigation, search-only ones included: select primitives so URL writes don't re-render the page.
  const organizationId = orgRouteApi.useRouteContext({ select: (context) => context.organizationId });
  const tenantId = orgRouteApi.useRouteContext({ select: (context) => context.tenantId });
  return useSuspenseQuery(organizationQueryOptions(organizationId, tenantId)).data;
}
