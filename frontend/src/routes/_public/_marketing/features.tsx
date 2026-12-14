// review:flipvanhaaren status:reviewed (2026-12-14, 0b196d50)

import { createFileRoute } from '@tanstack/react-router';
import i18n from 'i18next';
import { FeaturesPage } from '~/modules/marketing/features-page';
import { pageHead } from '~/utils/app-title';

export const Route = createFileRoute('/_public/_marketing/features')({
  head: () => pageHead(i18n.t('c:features')),
  component: FeaturesPage,
});
