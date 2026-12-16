// review:reviewed by:flipvanhaaren (2026-12-16, dd43af28)

import type { ComponentProps } from 'react';
import { cn } from '~/utils/cn';

export function Skeleton({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="skeleton" className={cn('bg-accent/50 animate-pulse rounded-md', className)} {...props} />;
}
