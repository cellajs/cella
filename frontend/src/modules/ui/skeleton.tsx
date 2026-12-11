// review status:unreviewed

import { cn } from '~/utils/cn';

/** Fades in from its first frame, without the wait a spinner has, then pulses. */
export function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="skeleton" className={cn('bg-accent/50 animate-skeleton rounded-md', className)} {...props} />;
}
