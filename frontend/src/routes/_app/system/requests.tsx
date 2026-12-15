// review:reviewed by:flipvanhaaren (2026-12-14, 82bc86ba)

import { createFileRoute, stripSearchParams } from '@tanstack/react-router';
import { requestsRouteSearchParamsSchema, requestsSearchDefaults } from '~/modules/requests/search-params-schemas';
import { RequestsTable } from '~/modules/requests/table/requests-table';
import { withSuspense } from '~/modules/shell/with-suspense';
import { tabHead } from '~/utils/app-title';

export const Route = createFileRoute('/_app/system/requests')({
  staticData: { navTab: { id: 'requests', label: 'c:request_other', description: 'c:tab_requests.text' } },
  validateSearch: requestsRouteSearchParamsSchema,
  search: { middlewares: [stripSearchParams(requestsSearchDefaults)] },
  head: ({ match }) => tabHead(match),
  component: withSuspense(RequestsTable),
});
