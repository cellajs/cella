import { createFileRoute, stripSearchParams } from '@tanstack/react-router';
import i18n from 'i18next';
import { membersRouteSearchParamsSchema, membersSearchDefaults } from '~/modules/memberships/search-params-schemas';
import { OrganizationMembersComponent } from '~/modules/organization/route-components';
import { cachedOrganizationName } from '~/modules/organization/route-logic';
import { pageHead } from '~/utils/app-title';

export const Route = createFileRoute('/_app/$tenantId/$organizationSlug/organization/members')({
  staticData: { navTab: { id: 'members', label: 'c:member_other', description: 'c:tab_members.text', requires: 'people' } },
  validateSearch: membersRouteSearchParamsSchema,
  search: { middlewares: [stripSearchParams(membersSearchDefaults)] },
  head: ({ match }) => pageHead(`${i18n.t('c:member_other')} · ${cachedOrganizationName(match.context)}`),
  component: OrganizationMembersComponent,
});
