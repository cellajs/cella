// review:reviewed by:flipvanhaaren (2026-12-14, c3158375)

import { createFileRoute, stripSearchParams } from '@tanstack/react-router';
import { tenantsRouteSearchParamsSchema, tenantsSearchDefaults } from '~/modules/tenants/search-params-schemas';
import { TenantsTable } from '~/modules/tenants/table/tenants-table';
import { withSuspense } from '~/routes/-route-utils';
import { tabHead } from '~/utils/app-title';

export const Route = createFileRoute('/_app/system/tenants')({
  staticData: { navTab: { id: 'tenants', label: 'c:tenant_other', description: 'c:tab_tenants.text', order: 10 } },
  validateSearch: tenantsRouteSearchParamsSchema,
  search: { middlewares: [stripSearchParams(tenantsSearchDefaults)] },
  head: ({ match }) => tabHead(match),
  component: withSuspense(TenantsTable),
});
