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

  useBodyClass({ 'sheeter-open': sheets.some((sheet) => sheet.open) });

  useOnPathChange((pathname) => sheeter.getState().removeOnRouteChange(pathname));

  useEffect(() => sheeter.getState().drop(), [isMobile]);

  return sheets.map((sheet) => {
    const SheetComponent = isMobile ? SheeterDrawer : SheeterSheet;
    return <SheetComponent key={sheet.id} sheet={sheet} />;
  });
}
