// review:reviewed by:flipvanhaaren (2026-12-14, 0a6dbf6b)

import { createFileRoute } from '@tanstack/react-router';
import { guardNavTabs } from '~/modules/common/page/tab-routes';
import { SystemPage } from '~/modules/system/system-page';
import { requireSystemAdmin, requireSystemStepUp } from '~/routes/-permission-guard';

export const Route = createFileRoute('/_app/system')({
  staticData: { floatingNavButtons: { left: 'menu' }, tabsSlot: 'system.tabs' },
  beforeLoad: ({ matches }) => {
    requireSystemAdmin();
    guardNavTabs(matches, '/_app/system');
  },
  // A loader runs under the mounted app layout, which holds the dialog.
  loader: async ({ cause }) => {
    if (cause === 'enter') await requireSystemStepUp();
  },
  component: SystemPage,
});
