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
  const mode = isMobile ? 'drawer' : 'sheet';
  const hasOpenSheet = sheets.some((sheet) => sheet.open);

  useBodyClass({ 'sheeter-open': hasOpenSheet });

  useOnPathChange((pathname) => sheeter.getState().removeOnRouteChange(pathname));

  useEffect(() => sheeter.getState().drop(), [mode]);

  const SheetComponent = isMobile ? SheeterDrawer : SheeterSheet;
  return sheets.map((sheet) => <SheetComponent key={`${sheet.id}-${mode}`} sheet={sheet} />);
}
