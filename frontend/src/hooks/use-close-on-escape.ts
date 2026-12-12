// review:flipvanhaaren status:reviewed (2026-12-12, 2ca84142)

import { useState } from 'react';
import { useEventListener } from '~/hooks/use-event-listener';

interface UseCloseOnEscapeOptions<Details> {
  /** When set, the caller handles Escape itself. */
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean, eventDetails: Details) => void;
}

/** Escape closes hover content from anywhere (WCAG 1.4.13), also while a dialog stops the key from bubbling. */
export function useCloseOnEscape<Details>({ open, defaultOpen = false, onOpenChange }: UseCloseOnEscapeOptions<Details>) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const controlled = open !== undefined;

  useEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') setUncontrolledOpen(false);
    },
    { enabled: !controlled && uncontrolledOpen, capture: true },
  );

  const handleOpenChange = (nextOpen: boolean, eventDetails: Details) => {
    setUncontrolledOpen(nextOpen);
    onOpenChange?.(nextOpen, eventDetails);
  };

  return { open: controlled ? open : uncontrolledOpen, onOpenChange: handleOpenChange };
}
