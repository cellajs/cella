// review:unreviewed

import { type RefObject, useRef } from 'react';
import { appConfig } from 'shared';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { topZone, useScrollVisibility } from '~/hooks/use-scroll-visibility';
import { CountBadge } from '~/modules/common/count-badge';
import type { IconComponent } from '~/modules/common/icons/types';
import { FloatingNavButton } from '~/modules/navigation/floating-nav/button';
import { useScrolledPast } from '~/modules/navigation/floating-nav/use-scrolled-past';
import { useNavigationStore } from '~/modules/navigation/navigation-store';

interface FloatingActionProps {
  icon: IconComponent;
  label: string;
  /** Labels the action for a screen reader when `label` alone is too short. */
  ariaLabel?: string;
  /** Shown as a count on the button's corner. */
  badge?: number;
  /** Gets the button's ref, for a dialog to return focus to. */
  onClick: (triggerRef: RefObject<HTMLButtonElement | null>) => void;
}

/** A page's main action on a phone; render at most one per page. */
export function FloatingAction({ icon, label, ariaLabel, badge, onClick }: FloatingActionProps) {
  const isMobile = useBreakpointBelow('sm');
  const isVisible = useScrollVisibility(isMobile);
  const isAtTop = !useScrolledPast(topZone, isMobile);
  const floatingNavActive = useNavigationStore((state) => state.floatingNavActive);
  const buttonRef = useRef<HTMLButtonElement>(null);

  if (!isMobile) return null;

  return (
    <FloatingNavButton
      ref={buttonRef}
      id="floating-action"
      icon={icon}
      label={label}
      ariaLabel={ariaLabel ?? label}
      labelVisible={isAtTop}
      variant="default"
      onClick={() => onClick(buttonRef)}
      concealed={!isVisible}
      statusBadge={!!badge && <CountBadge count={badge} className="absolute -top-1 -right-1" />}
      // Clears the bottom nav bar, which is absent while the floating menu shows
      className={appConfig.navigation.navBar && !floatingNavActive ? 'bottom-[calc(5rem+var(--bottom-inset))]' : undefined}
    />
  );
}
