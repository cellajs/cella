// review:unreviewed

import type { ReactNode } from 'react';
import { cn } from '~/utils/cn';

export function CenteredPage({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center pt-12 pb-16 md:pt-[15svh]">
      <div
        className={cn('w-full transition-[opacity,translate] duration-200 ease-out starting:opacity-0 motion-safe:starting:translate-y-1', className)}
      >
        {children}
      </div>
    </div>
  );
}
