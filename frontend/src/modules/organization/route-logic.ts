// review:unreviewed

import { notFound, type ParsedLocation, redirect } from '@tanstack/react-router';
import { listOrganizations } from 'sdk';
import { isLinkCode } from 'shared/short-link';
import type { TabGuardMatch } from '~/modules/common/page/tab-routes';
import { guardChannelTabs } from '~/modules/entities/use-channel-tab-options';
import { findOrganizationByIdOrSlug, organizationQueryOptions } from '~/modules/organization/query';
import { resolveChannelBySlug } from '~/query/lists/resolve-channel-by-slug';
import { queryClient } from '~/query/query-client';
import { getRouter, type RouteCause } from '~/routes/-router-instance';

interface OrganizationRouteContext {
  organizationId: string;
}

interface OrganizationLayoutBeforeLoadArgs {
  params: { organizationSlug: string };
  cause: RouteCause;
}

export const organizationLayoutBeforeLoad = async ({ params, cause }: OrganizationLayoutBeforeLoadArgs): Promise<OrganizationRouteContext> => {
  // A bare `/@` matches the layout with an empty slug.
  if (!params.organizationSlug) throw notFound();

  const organization = await resolveChannelBySlug({
    params,
    slugParam: 'organizationSlug',
    findInCache: findOrganizationByIdOrSlug,
    detailQueryOptions: organizationQueryOptions,
    // The list is filtered by read grants: the slug of an organization the user may not read resolves to nothing
    fetchBySlug: async (slug) => (await listOrganizations({ query: { slug, include: ['counts'] } })).results.at(0),
    // Preloads and in-route param changes reuse a stale organization; a fresh entry revalidates it
    cause,
  });

  return { organizationId: organization.id };
};

interface OrganizationTabsBeforeLoadArgs {
  context: OrganizationRouteContext;
  matches: readonly TabGuardMatch[];
}

export const organizationTabsBeforeLoad = async ({ context, matches }: OrganizationTabsBeforeLoadArgs): Promise<void> => {
  const options = organizationQueryOptions(context.organizationId);
  const organization = await queryClient.query({ ...options, staleTime: 'static' });
  await guardChannelTabs(matches, '/_app/@{$organizationSlug}/organization', organization);
};

// A slug starts with a letter or digit: `@` starts an organization path and `+` a short link.
const slugStart = /^[a-z0-9]/i;

/** Redirects a bare organization path (`/acme/...`) to `/@acme/...`. A first segment that any app page starts with is left to the router. */
export function bareOrganizationPathBeforeLoad(location: ParsedLocation): void {
  const first = location.pathname.split('/')[1].toLowerCase();
  if (!slugStart.test(first)) return;
  // A link code without its `+` is no slug: sent on as one, it would reach the organization lookup and its log.
  if (isLinkCode(first)) return;
  if (Object.keys(getRouter().routesByPath).some((path) => path.split('/')[1] === first)) return;
  throw redirect({ href: `/@${location.href.slice(1)}`, replace: true });
}
