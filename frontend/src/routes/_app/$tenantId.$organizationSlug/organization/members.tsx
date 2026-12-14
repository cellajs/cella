// review:flipvanhaaren status:reviewed (2026-12-14, c9d05733)

import { createFileRoute, stripSearchParams } from '@tanstack/react-router';
import { membersRouteSearchParamsSchema, membersSearchDefaults } from '~/modules/memberships/search-params-schemas';
import { OrganizationMembersComponent } from '~/modules/organization/route-components/members';
import { cachedOrganizationName } from '~/modules/organization/route-logic';
import { tabHead } from '~/utils/app-title';

export const Route = createFileRoute('/_app/$tenantId/$organizationSlug/organization/members')({
  staticData: { navTab: { id: 'members', label: 'c:member_other', description: 'c:tab_members.text', requires: 'people' } },
  validateSearch: membersRouteSearchParamsSchema,
  search: { middlewares: [stripSearchParams(membersSearchDefaults)] },
  head: ({ match }) => tabHead(match, cachedOrganizationName(match.context)),
  component: OrganizationMembersComponent,
});
