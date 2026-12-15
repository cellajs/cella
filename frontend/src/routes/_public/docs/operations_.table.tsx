// review:reviewed by:flipvanhaaren (2026-12-14, ede345a0)

import { createFileRoute } from '@tanstack/react-router';
import i18n from 'i18next';
import { OperationsTable } from '~/modules/docs/operations/operations-table/operations-table';
import { operationsLoader } from '~/modules/docs/route-logic';
import { operationsTableRouteSearchParamsSchema } from '~/modules/docs/search-params-schemas';
import { stripForeignParams } from '~/modules/docs/strip-foreign-params';
import { withSuspense } from '~/modules/shell/with-suspense';
import { pageHead } from '~/utils/app-title';

/** Sibling view of the operations route: the trailing underscore keeps it un-nested. */
export const Route = createFileRoute('/_public/docs/operations_/table')({
  validateSearch: operationsTableRouteSearchParamsSchema,
  search: { middlewares: [stripForeignParams('operationTag', 'schemaTag')] },
  loader: operationsLoader,
  head: () => pageHead(i18n.t('c:operations_table')),
  component: withSuspense(OperationsTable),
});
