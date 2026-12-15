// review:unreviewed

import { type ReactNode, Suspense, useState } from 'react';
import type { TKey } from '~/lib/i18n-locales';
import { LocalTabNav } from '~/modules/common/page/local-tab-nav';

export interface SheetTab {
  id: string;
  label: TKey;
  element: ReactNode;
}

export function SheetTabs({ tabs }: { tabs: SheetTab[] }) {
  // Stores the id: when a sheet update passes new tabs, the current tab shows the new element
  const [currentId, setCurrentId] = useState(tabs[0].id);
  const currentTab = tabs.find((tab) => tab.id === currentId) ?? tabs[0];

  return (
    <div className="mb-20">
      {tabs.length > 1 && <LocalTabNav tabs={tabs} activeId={currentTab.id} onTabChange={setCurrentId} />}
      <div className="container">
        <Suspense>{currentTab.element}</Suspense>
      </div>
    </div>
  );
}
