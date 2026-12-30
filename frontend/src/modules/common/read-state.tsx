// review:unreviewed

import type { ReactNode } from 'react';
import { cn } from '~/utils/cn';

interface DimWhileReadProps {
  /** True while the content is the last response and the next one loads. */
  reading: boolean;
  className?: string;
  children: ReactNode;
}

/** A view that reads again keeps the last response on screen: dimmed after 150 ms, which a fast response never reaches. */
export function DimWhileRead({ reading, className, children }: DimWhileReadProps) {
  return (
    <div
      aria-busy={reading || undefined}
      className={cn('flex flex-col transition-opacity', reading && 'pointer-events-none opacity-50 delay-150', className)}
    >
      {children}
    </div>
  );
}

/** @public True until a read has its first response or failure: what stands below it waits that long, and for no retry. */
export const isFirstAttempt = ({ isLoading, failureCount }: { isLoading: boolean; failureCount: number }) => isLoading && failureCount === 0;
