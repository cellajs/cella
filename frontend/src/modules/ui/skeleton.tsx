// review:reviewed by:flipvanhaaren (2026-12-16, dd43af28)

import type { ComponentProps } from 'react';
import { cn } from '~/utils/cn';

export function Skeleton({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="skeleton"
      // The pulse starts once the bar has faded in, since an animation overrides a transition of its property.
      className={cn('bg-accent/50 mount-fade animate-pulse rounded-md duration-300 [animation-delay:300ms]', className)}
      {...props}
    />
  );
}
