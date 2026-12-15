// review:unreviewed

import type { ReactNode } from 'react';
import { backIfCurrent, type InternalDropdown, removeIfCurrent } from '~/modules/common/dropdowner/dropdowner-store';
import { type OverlayClose, OverlayCloseContext } from '~/modules/common/overlay/overlay-close';

interface DropdownerContentProps {
  dropdown: InternalDropdown;
  surface: OverlayClose['surface'];
  children: ReactNode;
}

export function DropdownerContent({ dropdown, surface, children }: DropdownerContentProps) {
  const overlay: OverlayClose = {
    close: () => removeIfCurrent(dropdown.key),
    back: () => backIfCurrent(dropdown.key),
    surface,
    canGoBack: dropdown.history.length > 0,
  };

  return <OverlayCloseContext value={overlay}>{children}</OverlayCloseContext>;
}
