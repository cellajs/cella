// review status:unreviewed

import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { closeNavSheet, closeStackedNavSheet } from '~/modules/navigation/nav-sheet';
import { navigationStore, useNavigationStore } from '~/modules/navigation/navigation-store';
import { Button } from '~/modules/ui/button';
import { useUIStore } from '~/modules/ui/ui-store';
import { cn } from '~/utils/cn';
import { tw } from '~/utils/tw';

/** The `content` target is the app's `<main>` itself. */
export const focusTargets = {
  sheet: 'focus-target-sheet',
  content: 'app-content-inner',
  sidebar: 'focus-target-sidebar',
  skipLink: 'skip-link',
} as const;

/** The sheet's target also takes the sheet's initial focus: no tooltip opens with the sheet. */
export function FocusTarget({ target }: { target: 'sheet' | 'sidebar' }) {
  return <div id={focusTargets[target]} tabIndex={-1} data-autofocus={target === 'sheet' || undefined} className="sr-only" />;
}

/** Portaled content and a plain `<main>` take focus only with a `tabindex`. */
function focusElement(element: HTMLElement | null) {
  if (!element) return;
  if (!element.hasAttribute('tabindex')) element.setAttribute('tabindex', '-1');
  element.focus();
}

const focusById = (id: string) => focusElement(document.getElementById(id));

/** Fixed on focus to keep the page still; `size-px border-0 p-0` keeps the hidden button from adding height. */
const layoutStopClass = tw(
  'focus:shadow-floating sr-only size-px border-0 p-0 focus:not-sr-only focus:fixed focus:z-200 focus:h-10 focus:border focus:px-4',
);

/** First Tab stop of a layout with a sidebar: moves focus to `<main>`, past the sidebar (WCAG 2.4.1). */
export function SkipLink() {
  const { t } = useTranslation();
  const focusView = useUIStore((state) => state.focusView);

  if (focusView) return null;

  return (
    <Button
      id={focusTargets.skipLink}
      variant="outline"
      onClick={() => focusElement(document.querySelector('main'))}
      className={cn(layoutStopClass, 'focus:top-3 focus:left-3')}
    >
      {t('c:go_to_content')}
    </Button>
  );
}

/** Last Tab stop of a layout with a skip link: scrolls to the top, which focusing the skip link does not do. */
export function BackToStart() {
  const { t } = useTranslation();
  const focusView = useUIStore((state) => state.focusView);

  if (focusView) return null;

  const handleClick = () => {
    window.scrollTo(0, 0);
    focusById(focusTargets.skipLink);
  };

  return (
    <Button
      variant="outline"
      onClick={handleClick}
      className={cn(layoutStopClass, 'focus:bottom-[calc(1rem+var(--bottom-inset))] focus:left-1/2 focus:-translate-x-1/2')}
    >
      {t('c:go_to_start')}
    </Button>
  );
}

const bridges = {
  'to-sheet': { target: focusTargets.sheet, label: 'c:go_to_panel' },
  'to-content': { target: focusTargets.content, label: 'c:go_to_content' },
  'to-sidebar': { target: focusTargets.sidebar, label: 'c:go_to_navigation' },
} as const;

export function FocusBridge({ direction, className }: { direction: keyof typeof bridges; className?: string }) {
  const { t } = useTranslation();
  const navSheetOpen = useNavigationStore((state) => state.navSheetOpen);
  const focusView = useUIStore((state) => state.focusView);

  if (direction === 'to-sheet' && !navSheetOpen) return null;
  // An app without a nav bar has no sidebar, and focus view hides the sidebar
  if (direction === 'to-sidebar' && (!appConfig.navigation.navBar || focusView)) return null;

  const { target, label } = bridges[direction];

  const handleClick = () => {
    if (direction === 'to-sheet') return focusById(target);

    if (navigationStore.getState().keepNavOpen) closeStackedNavSheet();
    else closeNavSheet();
    // One frame lets the closing sheet release the page, after which its `finalFocus` leaves focus on the target.
    requestAnimationFrame(() => focusById(target));
  };

  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={handleClick}
      className={cn('sr-only focus:not-sr-only focus:relative focus:z-200 max-sm:hidden', className)}
    >
      {t(label)}
    </Button>
  );
}
