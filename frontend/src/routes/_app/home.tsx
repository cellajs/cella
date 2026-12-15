// review:reviewed by:flipvanhaaren (2026-12-14, b6d3069d)

import { createFileRoute } from '@tanstack/react-router';
import i18n from 'i18next';
import { HomePage } from '~/modules/home/home-page';
import { homeLoader } from '~/modules/home/route-logic';
import { withSuspense } from '~/modules/shell/with-suspense';
import { userSheetSearchSchema } from '~/modules/user/search-params-schemas';
import { pageHead } from '~/utils/app-title';

export const Route = createFileRoute('/_app/home')({
  validateSearch: userSheetSearchSchema,
  loader: homeLoader,
  head: () => pageHead(i18n.t('c:home')),
  component: withSuspense(HomePage),
});
