// review status:unreviewed

import { cn } from '~/utils/cn';

/** Same color as the line under a page's tabs. */
export function NavSheetDivider({ className }: { className?: string }) {
  return <div aria-hidden className={cn('bg-border mx-3 h-px shrink-0', className)} />;
}
