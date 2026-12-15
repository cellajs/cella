// review:reviewed by:flipvanhaaren (2026-12-14, 0e55fb1e)

import { createFileRoute } from '@tanstack/react-router';
import i18n from 'i18next';
import { requireSession } from '~/modules/auth/route-logic';
import { stripForeignParams } from '~/modules/docs/strip-foreign-params';
import { pagesRouteSearchParamsSchema } from '~/modules/page/search-params-schemas';
import { PagesTable } from '~/modules/page/table/pages-table';
import { withSuspense } from '~/modules/shell/with-suspense';
import { pageHead } from '~/utils/app-title';

/** The pages table is for signed-in editors: the only page under the public layout that needs a session. */
export const Route = createFileRoute('/_public/docs/pages')({
  validateSearch: pagesRouteSearchParamsSchema,
  search: { middlewares: [stripForeignParams('operationTag', 'schemaTag', 'filter', 'orderBy')] },
  beforeLoad: ({ location }) => requireSession(location),
  head: () => pageHead(i18n.t('c:page_other')),
  component: withSuspense(PagesTable),
});
