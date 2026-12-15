// review:unreviewed

import { useEffect } from 'react';
import { useBodyClass } from '~/hooks/use-body-class';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { useOnPathChange } from '~/modules/common/overlay/store-helpers';
import { SheeterDrawer } from '~/modules/common/sheeter/drawer';
import { SheeterSheet } from '~/modules/common/sheeter/sheet';
import { sheeter, useSheeter } from '~/modules/common/sheeter/sheeter-store';

export function Sheeter() {
  const isMobile = useBreakpointBelow('sm');
  const sheets = useSheeter((state) => state.sheets);
  // Part of the element keys, so crossing the breakpoint remounts the overlay
  const mode = isMobile ? 'drawer' : 'sheet';
  // A sheet sliding out no longer blocks the page
  const hasOpenSheet = sheets.some((sheet) => sheet.open);

  // Dialogs opened from a sheet stack above it through this class
  useBodyClass({ 'sheeter-open': hasOpenSheet });

  useOnPathChange((pathname) => sheeter.getState().removeOnRouteChange(pathname));

  // The remount cuts an exit short
  useEffect(() => sheeter.getState().drop(), [mode]);

  const SheetComponent = isMobile ? SheeterDrawer : SheeterSheet;
  return sheets.map((sheet) => <SheetComponent key={`${sheet.id}-${mode}`} sheet={sheet} />);
}
