// review:unreviewed

import type { RegisteredRouter, RouterState } from '@tanstack/react-router';
import { noPageOrganization } from 'shared/page-organization';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { queryClient } from '~/query/query-client';
import { getRouter } from '~/routes/-router-instance';

/** The organization layout's context among `matches`, matched by shape: importing the layout route would create an import cycle that breaks Vite HMR. */
export function organizationContextOf(matches: RouterState<RegisteredRouter['routeTree']>['matches']) {
  for (const { context } of matches) {
    if (context && 'organizationId' in context) return context;
  }
  return undefined;
}

/** Null outside an org layout. */
export const getRouteOrganizationId = (): string | null => organizationContextOf(getRouter().state.matches)?.organizationId ?? null;

/** Undefined while the router loads a page: reads for the page being opened count as the person's. */
export function getPageOrganizationId(): string | undefined {
  const { status, isLoading } = getRouter().state;
  if (status === 'pending' || isLoading) return undefined;
  return getRouteOrganizationId() ?? noPageOrganization;
}

interface OrgTenantIdSource {
  organizationId?: string | null;
  tenantId?: string | null;
}

export function resolveQueryOrgTenantIds(cached: OrgTenantIdSource | undefined, resource: string): { organizationId: string; tenantId: string } {
  const organizationId = cached?.organizationId ?? getRouteOrganizationId();
  const tenantId = cached?.tenantId ?? organizationContextOf(getRouter().state.matches)?.tenantId;
  if (!organizationId || !tenantId) throw new Error(`Cannot resolve organizationId/tenantId for ${resource} fetch`);
  return { organizationId, tenantId };
}

/** The tenant of an organization the user belongs to, from the cached memberships; null before they load. */
export function getTenantIdForOrg(organizationId: string): string | null {
  const data = queryClient.getQueryData(myMembershipsQueryOptions().queryKey);
  return data?.results.find((item) => item.organizationId === organizationId)?.tenantId ?? null;
}
