// review:reviewed by:flipvanhaaren (2026-12-14, b99f98d8)

import { createFileRoute } from '@tanstack/react-router';
import i18n from 'i18next';
import { OAuthConsentPage } from '~/modules/auth/oauth/oauth-consent-page';
import { consentRouteSearchParamsSchema } from '~/modules/auth/search-params-schemas';
import { pageHead } from '~/utils/app-title';

/** The authorization server sends a person here to approve a client. */
export const Route = createFileRoute('/_public/auth/consent')({
  validateSearch: consentRouteSearchParamsSchema,
  head: () => pageHead(i18n.t('c:authorize')),
  component: OAuthConsentPage,
});
