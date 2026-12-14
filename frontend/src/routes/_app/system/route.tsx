// review:flipvanhaaren status:reviewed (2026-12-14, 0a6dbf6b)

import { createFileRoute } from '@tanstack/react-router';
import { guardNavTabs } from '~/modules/common/page/tab-nav';
import { SystemPage } from '~/modules/system/system-page';
import { requireSystemAdmin } from '~/routes/-permission-guard';

export const Route = createFileRoute('/_app/system')({
  staticData: { floatingNavButtons: { left: 'menu' }, tabsSlot: 'system.tabs' },
  beforeLoad: ({ matches }) => {
    requireSystemAdmin();
    guardNavTabs(matches, '/_app/system');
  },
  component: SystemPage,
});
