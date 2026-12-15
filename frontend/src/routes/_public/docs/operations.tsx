// review:reviewed by:flipvanhaaren (2026-12-14, 3510d89b)

import { createFileRoute } from '@tanstack/react-router';
import i18n from 'i18next';
import { OperationsPage } from '~/modules/docs/operations/operations-page';
import { operationsLoader } from '~/modules/docs/route-logic';
import { operationsRouteSearchParamsSchema } from '~/modules/docs/search-params-schemas';
import { stripForeignParams } from '~/modules/docs/strip-foreign-params';
import { withSuspense } from '~/modules/shell/with-suspense';
import { pageHead } from '~/utils/app-title';

export const Route = createFileRoute('/_public/docs/operations')({
  validateSearch: operationsRouteSearchParamsSchema,
  search: { middlewares: [stripForeignParams('schemaTag', 'orderBy')] },
  loader: operationsLoader,
  head: () => pageHead(i18n.t('c:operation_other')),
  component: withSuspense(OperationsPage),
});
