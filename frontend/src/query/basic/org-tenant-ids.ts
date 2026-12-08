import type { ListMyMembershipsResponse } from 'sdk';
import { noPageOrganization } from 'shared/page-organization';
import { meKeys } from '~/modules/me/query';
import { queryClient } from '~/query/query-client';
import { getRouter } from '~/routes/-router-instance';

/** Null outside an org layout. */
export function getRouteOrganizationId(): string | null {
  for (const match of getRouter().state.matches) {
    const context = match.context;
    if (context && 'organizationId' in context) return context.organizationId;
  }
  return null;
}

/**
 * The organization the page shows, as `pageOrganizationHeader` names it. Undefined while the router loads a page: a
 * read of the page being opened, its organization's own included, is the person's.
 */
export function getPageOrganizationId(): string | undefined {
  const { status, isLoading } = getRouter().state;
  if (status === 'pending' || isLoading) return undefined;
  return getRouteOrganizationId() ?? noPageOrganization;
}

/** Null outside an org layout. */
function getRouteTenantId(): string | null {
  for (const match of getRouter().state.matches) {
    const context = match.context;
    if (context && 'tenantId' in context) return context.tenantId;
  }
  return null;
}

type OrgTenantIdSource = { organizationId?: string | null; tenantId?: string | null };

/** Prefers cached entity fields, then the current route. */
export function resolveQueryOrgTenantIds(cached: OrgTenantIdSource | undefined, resource: string): { organizationId: string; tenantId: string } {
  const organizationId = cached?.organizationId ?? getRouteOrganizationId();
  const tenantId = cached?.tenantId ?? getRouteTenantId();
  if (!organizationId || !tenantId) throw new Error(`Cannot resolve organizationId/tenantId for ${resource} fetch`);
  return { organizationId, tenantId };
}

/** The tenant of an organization the user belongs to, from the cached memberships; null before they load. */
export function getTenantIdForOrg(organizationId: string): string | null {
  const data = queryClient.getQueryData<ListMyMembershipsResponse>(meKeys.memberships);
  return data?.results.find((item) => item.organizationId === organizationId)?.tenantId ?? null;
}
