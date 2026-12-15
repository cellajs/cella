// review:reviewed by:flipvanhaaren (2026-12-14, 3e8d3757)

import { createFileRoute } from '@tanstack/react-router';
import i18n from 'i18next';
import { HomePage } from '~/modules/home/home-page';
import { withSuspense } from '~/modules/shell/with-suspense';
import { userSheetSearchSchema } from '~/modules/user/search-params-schemas';
import { pageHead } from '~/utils/app-title';

/** Renders the home page at `/` as well as at `/home`. */
export const Route = createFileRoute('/_app/')({
  validateSearch: userSheetSearchSchema,
  head: () => pageHead(i18n.t('c:home')),
  component: withSuspense(HomePage),
});
