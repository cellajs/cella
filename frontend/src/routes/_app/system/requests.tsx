// review:flipvanhaaren status:reviewed (2026-12-14, 82bc86ba)

import { createFileRoute, stripSearchParams } from '@tanstack/react-router';
import { withSuspense } from '~/modules/common/with-suspense';
import { requestsRouteSearchParamsSchema, requestsSearchDefaults } from '~/modules/requests/search-params-schemas';
import { RequestsTable } from '~/modules/requests/table/requests-table';
import { tabHead } from '~/utils/app-title';

export const Route = createFileRoute('/_app/system/requests')({
  staticData: { navTab: { id: 'requests', label: 'c:request_other', description: 'c:tab_requests.text' } },
  validateSearch: requestsRouteSearchParamsSchema,
  search: { middlewares: [stripSearchParams(requestsSearchDefaults)] },
  head: ({ match }) => tabHead(match),
  component: withSuspense(RequestsTable),
});
