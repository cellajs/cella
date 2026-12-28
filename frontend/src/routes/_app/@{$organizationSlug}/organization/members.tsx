// review:reviewed by:flipvanhaaren (2026-12-14, c9d05733)

import { createFileRoute, stripSearchParams } from '@tanstack/react-router';
import { UsersIcon } from 'lucide-react';
import { cachedChannelName } from '~/modules/entities/channel-route';
import { membersRouteSearchParamsSchema, membersSearchDefaults } from '~/modules/memberships/search-params-schemas';
import { OrganizationMembersComponent } from '~/modules/organization/route-components/members';
import { tabHead } from '~/utils/app-title';

export const Route = createFileRoute('/_app/@{$organizationSlug}/organization/members')({
  staticData: {
    navTab: { id: 'members', label: 'c:member_other', description: 'c:tab_members.text', requires: 'people', icon: UsersIcon },
    localSearchInSheet: true,
  },
  validateSearch: membersRouteSearchParamsSchema,
  search: { middlewares: [stripSearchParams(membersSearchDefaults)] },
  head: ({ match }) => tabHead(match, cachedChannelName('organization', match.context.organizationId)),
  component: OrganizationMembersComponent,
});
