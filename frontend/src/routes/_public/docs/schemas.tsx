// review:reviewed by:flipvanhaaren (2026-12-14, ce32203e)

import { createFileRoute } from '@tanstack/react-router';
import i18n from 'i18next';
import { schemasLoader } from '~/modules/docs/route-logic';
import { SchemasPage } from '~/modules/docs/schemas/schemas-page';
import { schemasRouteSearchParamsSchema } from '~/modules/docs/search-params-schemas';
import { stripForeignParams } from '~/modules/docs/strip-foreign-params';
import { withSuspense } from '~/modules/shell/with-suspense';
import { pageHead } from '~/utils/app-title';

export const Route = createFileRoute('/_public/docs/schemas')({
  validateSearch: schemasRouteSearchParamsSchema,
  search: { middlewares: [stripForeignParams('operationTag', 'q', 'filter', 'orderBy')] },
  loader: schemasLoader,
  head: () => pageHead(i18n.t('c:schema_other')),
  component: withSuspense(SchemasPage),
});
