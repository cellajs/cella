// review status:unreviewed

import { useRef } from 'react';
import type { AvatarEntity } from '~/modules/common/entity-avatar';
import { ActiveTabMarker, useTabIndicator } from '~/modules/common/page/tab-indicator';
import { type TabLabel, TabNavLabel, TabNavShell, tabNavItemClass } from '~/modules/common/page/tab-nav-shell';
import { getScrollParent, viewportTopOf } from '~/utils/scroll-parent';

export type LocalTab = TabLabel & { id: string };

interface LocalTabNavProps {
  tabs: LocalTab[];
  activeId: string;
  onTabChange: (id: string) => void;
  title?: string;
  avatar?: AvatarEntity;
  className?: string;
}

/** `PageTabNav` for a view without URL state. */
export function LocalTabNav({ tabs, activeId, onTabChange, title, avatar, className }: LocalTabNavProps) {
  const indicator = useTabIndicator();
  // Scroll-reset target above the bar: inside a sheet the window-scoped useScrollReset() has no effect
  const sentinelRef = useRef<HTMLDivElement>(null);

  const scrollToReset = () => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    if (sentinel.getBoundingClientRect().top < viewportTopOf(getScrollParent(sentinel))) {
      sentinel.scrollIntoView({ behavior: 'instant', block: 'start' });
    }
  };

  // The new tab's `ActiveTabMarker` scrolls the tab into view
  const select = (id: string) => {
    onTabChange(id);
    scrollToReset();
  };

  return (
    <>
      <div ref={sentinelRef} aria-hidden className="h-0" />
      <TabNavShell title={title} avatar={avatar} className={className} indicator={indicator}>
        {tabs.map(({ id, ...caption }) => {
          const isActive = id === activeId;
          return (
            <button
              key={id}
              // data-tab, not id="tab-…": PageTabNav uses those ids and may render on the page behind this sheet
              data-tab={id}
              type="button"
              className={tabNavItemClass}
              data-active={isActive || undefined}
              aria-current={isActive || undefined}
              onClick={() => select(id)}
            >
              <TabNavLabel {...caption} />
              {isActive && <ActiveTabMarker indicator={indicator} />}
            </button>
          );
        })}
      </TabNavShell>
    </>
  );
}
