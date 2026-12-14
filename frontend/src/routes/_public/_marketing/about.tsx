// review:flipvanhaaren status:reviewed (2026-12-14, 9110ce1b)

import { createFileRoute } from '@tanstack/react-router';
import i18n from 'i18next';
import { AboutPage } from '~/modules/marketing/about/about-page';
import { pageHead } from '~/utils/app-title';

export const Route = createFileRoute('/_public/_marketing/about')({
  head: () => pageHead(i18n.t('c:about')),
  component: AboutPage,
});
