// review:unreviewed

import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { toastManager } from '~/modules/common/toaster/toaster';
import { Toaster } from '~/modules/ui/toast';

export function ToasterProvider() {
  const isMobile = useBreakpointBelow('sm');

  return <Toaster toastManager={toastManager} position={isMobile ? 'top' : 'bottom'} />;
}
