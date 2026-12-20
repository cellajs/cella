// review:unreviewed

import { useRef } from 'react';
import { CountBadge } from '~/modules/common/count-badge';
import type { IconComponent } from '~/modules/common/icons/types';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';
import { Button } from '~/modules/ui/button';

export interface TableBarAction {
  icon: IconComponent;
  /** Translated text; a phone row keeps it for screen readers only. */
  label: string;
  ariaLabel?: string;
  /** Shown as a count on the button's corner, such as the files an upload keeps. */
  badge?: number;
  /** Receives the button's ref, for a dialog to return focus to. */
  onClick: (triggerRef: TriggerRef) => void;
}

export function TableBarActionButton({ icon: Icon, label, ariaLabel, badge, onClick }: TableBarAction) {
  const buttonRef = useRef<HTMLButtonElement>(null);

  return (
    <Button ref={buttonRef} aria-label={ariaLabel} className="relative" onClick={() => onClick(buttonRef)}>
      <Icon />
      <span className="max-sm:sr-only">{label}</span>
      {!!badge && <CountBadge count={badge} className="absolute -top-2 -right-2" />}
    </Button>
  );
}
