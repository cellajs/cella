// review status:unreviewed

import type { ReactNode } from 'react';
import { cn } from '~/utils/cn';

/** Content sits a fixed distance below the top: data that arrives later grows the page downward. */
export function CenteredPage({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center pt-12 pb-16 md:pt-[15svh]">
      <div className={cn('page-enter w-full', className)}>{children}</div>
    </div>
  );
}
