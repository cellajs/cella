// review:unreviewed

import { useRef } from 'react';
import type { PageHeaderContent } from '~/modules/common/page/header';
import { useTabIndicator } from '~/modules/common/page/tab-indicator';
import { type TabLabel, TabNavItem, TabNavShell } from '~/modules/common/page/tab-nav-shell';
import { scrollBackTo } from '~/modules/common/scroll-reset';

export type LocalTab = TabLabel & { id: string };

interface LocalTabNavProps {
  tabs: LocalTab[];
  activeId: string;
  onTabChange: (id: string) => void;
  header?: PageHeaderContent;
  className?: string;
}

/** `PageTabNav` for a view without URL state. */
export function LocalTabNav({ tabs, activeId, onTabChange, header, className }: LocalTabNavProps) {
  const indicator = useTabIndicator();
  // Scroll-back target above the bar: a view in a sheet sits in no `ScrollReset`
  const sentinelRef = useRef<HTMLDivElement>(null);

  // The new tab's `ActiveTabMarker` scrolls the tab into view
  const select = (id: string) => {
    onTabChange(id);
    if (sentinelRef.current) scrollBackTo(sentinelRef.current);
  };

  return (
    <>
      <div ref={sentinelRef} aria-hidden className="h-0" />
      <TabNavShell header={header} className={className} indicator={indicator}>
        {tabs.map(({ id, ...caption }) => {
          const isActive = id === activeId;
          return (
            <TabNavItem
              key={id}
              {...caption}
              active={isActive}
              indicator={indicator}
              render={
                // data-tab, not id="tab-…": PageTabNav uses those ids and may render on the page behind this sheet
                <button type="button" data-tab={id} aria-current={isActive || undefined} onClick={() => select(id)} />
              }
            />
          );
        })}
      </TabNavShell>
    </>
  );
}
