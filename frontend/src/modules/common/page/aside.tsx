// review:unreviewed

import { Link } from '@tanstack/react-router';
import { useEffect, useEffectEvent, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { scrollToSectionOnClick } from '~/hooks/scroll-spy';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { useScrollSpy } from '~/hooks/use-scroll-spy';
import type { PlacementDescriptor } from '~/lib/placements';
import type { IconComponent } from '~/modules/common/icons/types';
import { type TabLabel, tabText } from '~/modules/common/page/tab-nav-shell';
import { Button } from '~/modules/ui/button';
import { getHasNavigated } from '~/routes/-nav-transition';
import { cn } from '~/utils/cn';

type PageAsideItem = Omit<PlacementDescriptor, 'label' | 'resource'> & TabLabel & { icon?: IconComponent; className?: string };

interface PageAsideProps {
  tabs: readonly PageAsideItem[];
  className?: string;
  /** Only after a navigation, and from `sm` up. */
  autoFocus?: boolean;
}

export function PageAside({ tabs, className, autoFocus }: PageAsideProps) {
  const isMobile = useBreakpointBelow('sm', false);
  const { t } = useTranslation();

  const sectionIds = tabs.map((tab) => tab.id);
  useScrollSpy(sectionIds);

  const firstTabRef = useRef<HTMLAnchorElement>(null);

  const focusFirstTab = useEffectEvent(() => {
    if (!isMobile && autoFocus && getHasNavigated()) firstTabRef.current?.focus();
  });
  useEffect(() => {
    focusFirstTab();
  }, []);

  return (
    <nav aria-label={t('c:docs.on_this_page')} className={cn('flex w-full flex-col gap-1', className)}>
      {tabs.map((tab, index) => {
        const { id, icon: Icon, destructive, className: tabClassName } = tab;
        return (
          <Button
            key={id}
            variant="ghost"
            size="lg"
            data-spy-link={id}
            className={cn(
              'w-full justify-start',
              destructive
                ? 'text-destructive hover:text-destructive'
                : 'text-muted-foreground focus-visible:text-foreground data-spy-active:text-foreground',
              'transition-[color,background-color]',
              'more-contrast:data-spy-active:inset-ring more-contrast:data-spy-active:inset-ring-input data-spy-active:bg-accent data-spy-active:font-medium',
              tabClassName,
            )}
            render={
              <Link
                ref={index === 0 ? firstTabRef : undefined}
                to="."
                hash={id}
                // Every link points at this page: without the hash, each would announce itself as the current page.
                activeOptions={{ includeHash: true }}
                onClick={(event) => scrollToSectionOnClick(event, id)}
                replace
              />
            }
          >
            {Icon && <Icon className="size-5" />}
            {tabText(t, tab)}
          </Button>
        );
      })}
    </nav>
  );
}
