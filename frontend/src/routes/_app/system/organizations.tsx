import { createFileRoute, stripSearchParams } from '@tanstack/react-router';
import { withSuspense } from '~/modules/common/with-suspense';
import { organizationsRouteSearchParamsSchema, organizationsTableSearchDefaults } from '~/modules/organization/search-params-schemas';
import { OrganizationsTable } from '~/modules/organization/table/organizations-table';
import { tabHead } from '~/utils/app-title';

export const Route = createFileRoute('/_app/system/organizations')({
  staticData: { navTab: { id: 'organizations', label: 'c:organization_other', description: 'c:tab_organizations.text' } },
  validateSearch: organizationsRouteSearchParamsSchema,
  search: { middlewares: [stripSearchParams(organizationsTableSearchDefaults)] },
  head: ({ match }) => tabHead(match),
  component: withSuspense(OrganizationsTable),
});
