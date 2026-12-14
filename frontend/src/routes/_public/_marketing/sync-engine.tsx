// review:flipvanhaaren status:reviewed (2026-12-14, d8ffddf2)

import { createFileRoute } from '@tanstack/react-router';
import i18n from 'i18next';
import { SyncEnginePage } from '~/modules/marketing/sync-engine-page';
import { pageHead } from '~/utils/app-title';

export const Route = createFileRoute('/_public/_marketing/sync-engine')({
  head: () => pageHead(i18n.t('c:sync_engine')),
  component: SyncEnginePage,
});
