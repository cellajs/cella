// review:reviewed by:flipvanhaaren (2026-12-16, dd43af28)

import type { ComponentProps } from 'react';
import { cn } from '~/utils/cn';

export function Skeleton({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="skeleton"
      // A fast response shows no bar. The pulse starts once the bar has faded in, since an animation overrides a transition of its property.
      className={cn(
        'bg-accent/50 mount-fade animate-pulse rounded-md delay-150 duration-150 [animation-delay:300ms] motion-reduce:animate-none',
        className,
      )}
      {...props}
    />
  );
}
