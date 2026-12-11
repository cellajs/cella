// review status:unreviewed

import { useSuspenseQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { organizationQueryOptions } from '~/modules/organization/query';

const orgRouteApi = getRouteApi('/_app/$tenantId/$organizationSlug/organization');

/** Reads the organization the layout's `beforeLoad` cached. */
export function useRouteOrganization() {
  // Route context rebuilds on each navigation, search-only ones too: selecting primitives avoids re-rendering the page.
  const organizationId = orgRouteApi.useRouteContext({ select: (context) => context.organizationId });
  const tenantId = orgRouteApi.useRouteContext({ select: (context) => context.tenantId });
  return useSuspenseQuery(organizationQueryOptions(organizationId, tenantId)).data;
}
