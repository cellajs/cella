// review:reviewed by:flipvanhaaren (2026-12-14, 82bc86ba)

import { createFileRoute, stripSearchParams } from '@tanstack/react-router';
import { submissionsRouteSearchParamsSchema, submissionsSearchDefaults } from '~/modules/submissions/search-params-schemas';
import { SubmissionsTable } from '~/modules/submissions/table/submissions-table';
import { withSuspense } from '~/routes/-route-utils';
import { tabHead } from '~/utils/app-title';

export const Route = createFileRoute('/_app/system/submissions')({
  staticData: { navTab: { id: 'submissions', label: 'c:submission_other', description: 'c:tab_submissions.text', order: 30 } },
  validateSearch: submissionsRouteSearchParamsSchema,
  search: { middlewares: [stripSearchParams(submissionsSearchDefaults)] },
  head: ({ match }) => tabHead(match),
  component: withSuspense(SubmissionsTable),
});
