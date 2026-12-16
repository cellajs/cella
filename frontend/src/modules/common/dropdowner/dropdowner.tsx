// review:unreviewed

import { useEffect } from 'react';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { useEventListener } from '~/hooks/use-event-listener';
import { DropdownerDrawer } from '~/modules/common/dropdowner/drawer';
import { DropdownerDropdown } from '~/modules/common/dropdowner/dropdown';
import { dropdowner, rememberPress, useDropdowner } from '~/modules/common/dropdowner/dropdowner-store';
import { useOnPathChange } from '~/modules/common/overlay/store-helpers';
import { Tooltip, TooltipContent } from '~/modules/ui/tooltip';

function DropdownerDoneTip() {
  const done = useDropdowner((state) => state.done);

  return (
    <>
      <span className="sr-only" aria-live="polite">
        {done?.open ? done.label : ''}
      </span>
      {done && (
        <Tooltip key={done.key} open={done.open}>
          <TooltipContent anchor={done.trigger} sideOffset={6} className="pointer-events-none">
            {done.label}
          </TooltipContent>
        </Tooltip>
      )}
    </>
  );
}

export function Dropdowner() {
  const isMobile = useBreakpointBelow('sm');
  const dropdowns = useDropdowner((state) => state.dropdowns);

  useEventListener('pointerdown', rememberPress, { capture: true });

  useOnPathChange(() => dropdowner.getState().removeAll({ isCleanup: true }));

  useEffect(() => dropdowner.getState().drop(), [isMobile]);

  return (
    <>
      {dropdowns.map((dropdown) => {
        const DropdownComponent = isMobile ? DropdownerDrawer : DropdownerDropdown;
        return <DropdownComponent key={dropdown.key} dropdown={dropdown} />;
      })}
      <DropdownerDoneTip />
    </>
  );
}
