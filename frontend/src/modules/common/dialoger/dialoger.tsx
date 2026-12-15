// review:unreviewed

import { useEffect } from 'react';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { DialogerDialog } from '~/modules/common/dialoger/dialog';
import { dialoger, useDialoger } from '~/modules/common/dialoger/dialoger-store';
import { DialogerDrawer } from '~/modules/common/dialoger/drawer';
import { useOnPathChange } from '~/modules/common/overlay/store-helpers';

export function Dialoger() {
  const isMobile = useBreakpointBelow('sm');
  const dialogs = useDialoger((state) => state.dialogs);

  useOnPathChange(() => dialoger.getState().removeAll({ isCleanup: true }));

  // Crossing the breakpoint remounts a dialog, which cuts its exit short
  useEffect(() => dialoger.getState().drop(), [isMobile]);

  if (!dialogs.length) return null;

  return dialogs.map((dialog) => {
    const DialogComponent = !isMobile || !dialog.drawerOnMobile ? DialogerDialog : DialogerDrawer;
    return <DialogComponent key={dialog.id} dialog={dialog} />;
  });
}
