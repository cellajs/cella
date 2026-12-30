// review:unreviewed

import { useDeferredValue, useEffect } from 'react';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { DialogerDialog } from '~/modules/common/dialoger/dialog';
import { dialoger, useDialoger } from '~/modules/common/dialoger/dialoger-store';
import { DialogerDrawer } from '~/modules/common/dialoger/drawer';
import { useOnPathChange } from '~/modules/common/overlay/store-helpers';

export function Dialoger() {
  // A commit after the sheets, which mount again at the breakpoint too: the last to mount takes the focus and hides the rest.
  const isMobile = useDeferredValue(useBreakpointBelow('sm'));
  const dialogs = useDialoger((state) => state.dialogs);

  useOnPathChange(() => dialoger.getState().removeAll({ isCleanup: true }));

  useEffect(() => dialoger.getState().drop(), [isMobile]);

  return dialogs.map((dialog) => {
    const DialogComponent = isMobile && dialog.drawerOnMobile ? DialogerDrawer : DialogerDialog;
    return <DialogComponent key={dialog.id} dialog={dialog} />;
  });
}
