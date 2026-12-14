// review:flipvanhaaren status:reviewed (2026-12-14, 17d215a5)

import { createFileRoute } from '@tanstack/react-router';
import { withSuspense } from '~/modules/common/with-suspense';
import { OrganizationLobby } from '~/modules/organization/organization-lobby';
import { cachedOrganizationName } from '~/modules/organization/route-logic';
import { pageHead } from '~/utils/app-title';

export const Route = createFileRoute('/_app/$tenantId/$organizationSlug/')({
  staticData: { floatingNavButtons: { left: 'menu' }, keepNavSheet: true },
  head: ({ match }) => pageHead(cachedOrganizationName(match.context)),
  component: withSuspense(OrganizationLobby),
});
