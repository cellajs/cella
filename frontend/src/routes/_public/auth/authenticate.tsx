// review:flipvanhaaren status:reviewed (2026-12-14, 07965062)

import { createFileRoute } from '@tanstack/react-router';
import i18n from 'i18next';
import { AuthenticatePage } from '~/modules/auth/authenticate-page';
import { authenticateBeforeLoad } from '~/modules/auth/route-logic';
import { authenticateRouteSearchParamsSchema } from '~/modules/auth/search-params-schemas';
import { pageHead } from '~/utils/app-title';

export const Route = createFileRoute('/_public/auth/authenticate')({
  validateSearch: authenticateRouteSearchParamsSchema,
  beforeLoad: authenticateBeforeLoad,
  head: () => pageHead(i18n.t('c:authentication')),
  component: AuthenticatePage,
});
