// review:flipvanhaaren status:reviewed (2026-12-14, 38b4c0ae)

import { createFileRoute } from '@tanstack/react-router';
import i18n from 'i18next';
import { ssoEntryRouteSearchParamsSchema } from '~/modules/auth/search-params-schemas';
import { SsoEntryPage } from '~/modules/auth/sso-entry-page';
import { pageHead } from '~/utils/app-title';

/** The sign-in link an institution shares. */
export const Route = createFileRoute('/_public/auth/sso/$connectionId')({
  validateSearch: ssoEntryRouteSearchParamsSchema,
  head: () => pageHead(i18n.t('c:sign_in')),
  component: SsoEntryPage,
});
