// review status:unreviewed

import { cn } from '~/utils/cn';

/** Pulses from its first frame, without the wait a spinner has. */
export function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="skeleton" className={cn('bg-accent/50 animate-pulse rounded-md', className)} {...props} />;
}
