// review:flipvanhaaren status:reviewed (2026-12-14, f2f2488f)

import { createFileRoute } from '@tanstack/react-router';
import i18n from 'i18next';
import { ContactPage } from '~/modules/marketing/contact-page';
import { pageHead } from '~/utils/app-title';

export const Route = createFileRoute('/_public/_marketing/contact')({
  head: () => pageHead(i18n.t('c:contact')),
  component: ContactPage,
});
