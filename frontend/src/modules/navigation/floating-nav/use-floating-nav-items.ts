// review:unreviewed

import { ArrowUpIcon, MenuIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { topZone } from '~/hooks/use-scroll-visibility';
import type { FloatingNavItem } from '~/modules/navigation/floating-nav/button';
import { useFirstTimeHint } from '~/modules/navigation/floating-nav/use-first-time-hint';
import { useScrolledPast } from '~/modules/navigation/floating-nav/use-scrolled-past';
import { scrollBehavior } from '~/utils/reduced-motion';

interface FloatingNavItemsOptions {
  /** Prefixes the item ids and keys the first-visit hint. */
  idPrefix: string;
  /** The scroll listeners run only while the page shows the floating nav. */
  enabled: boolean;
  /** Absent on a page without a menu: only the scroll-to-top button shows. */
  onToggleMenu?: () => void;
}

/** A page's floating menu toggle and scroll-to-top button; the toggle shows its label at the top of a first visit. */
export function useFloatingNavItems({ idPrefix, enabled, onToggleMenu }: FloatingNavItemsOptions): FloatingNavItem[] {
  const { t } = useTranslation();

  const showScrollTop = useScrolledPast(300, enabled);
  const isAtTop = !useScrolledPast(topZone, enabled);
  const showMenuLabel = useFirstTimeHint(`floating-menu-${idPrefix}`, enabled && isAtTop && !!onToggleMenu);

  return [
    ...(onToggleMenu
      ? [
          {
            id: `${idPrefix}-menu`,
            icon: MenuIcon,
            onClick: onToggleMenu,
            ariaLabel: t('c:toggle_menu'),
            direction: 'left' as const,
            label: t('c:menu'),
            labelVisible: showMenuLabel,
          },
        ]
      : []),
    {
      id: `${idPrefix}-scroll-top`,
      icon: ArrowUpIcon,
      onClick: () => window.scrollTo({ top: 0, behavior: scrollBehavior() }),
      ariaLabel: t('c:scroll_to_top'),
      visible: showScrollTop,
      direction: 'right',
    },
  ];
}
