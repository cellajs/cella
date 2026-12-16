// review:unreviewed

import { useRef } from 'react';
import type { IconComponent } from '~/modules/common/icons/types';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';
import { Button } from '~/modules/ui/button';

export interface TableBarAction {
  icon: IconComponent;
  /** Translated text; a phone row keeps it for screen readers only. */
  label: string;
  ariaLabel?: string;
  /** Receives the button's ref, for a dialog to return focus to. */
  onClick: (triggerRef: TriggerRef) => void;
}

export function TableBarActionButton({ icon: Icon, label, ariaLabel, onClick }: TableBarAction) {
  const buttonRef = useRef<HTMLButtonElement>(null);

  return (
    <Button ref={buttonRef} aria-label={ariaLabel} onClick={() => onClick(buttonRef)}>
      <Icon />
      <span className="max-sm:sr-only">{label}</span>
    </Button>
  );
}
