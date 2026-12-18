// review:reviewed by:flipvanhaaren (2026-12-14, 17d215a5)

import { createFileRoute } from '@tanstack/react-router';
import { cachedChannelName } from '~/modules/entities/channel-route';
import { OrganizationLobby } from '~/modules/organization/organization-lobby';
import { withSuspense } from '~/routes/-route-utils';
import { pageHead } from '~/utils/app-title';

export const Route = createFileRoute('/_app/$tenantId/$organizationSlug/')({
  staticData: { floatingNavButtons: { left: 'menu' }, keepNavSheet: true },
  head: ({ match }) => pageHead(cachedChannelName('organization', match.context.organizationId)),
  component: withSuspense(OrganizationLobby),
});
