import type { ReactNode } from 'react';
import { cn } from '~/utils/cn';

/** A page whose content sits in the middle column, a fixed distance below the top, and enters as one. Data that arrives later grows it downward. */
export function CenteredPage({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center pt-12 pb-16 md:pt-[15svh]">
      <div className={cn('page-enter w-full', className)}>{children}</div>
    </div>
  );
}
