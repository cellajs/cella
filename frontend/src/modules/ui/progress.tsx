// review status:unreviewed

import { Progress as ProgressPrimitive } from '@base-ui/react/progress';
import { cn } from '~/utils/cn';

/** `value` is a percentage; a null `value` shows a moving segment for a run nothing measures yet. */
export function Progress({ className, value, ...props }: ProgressPrimitive.Root.Props & { value?: number | null }) {
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      value={value ?? null}
      className={cn('bg-primary/20 relative h-2 w-full overflow-hidden rounded-full', className)}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className="bg-primary motion-safe:data-indeterminate:animate-progress-indeterminate h-full transition-all data-indeterminate:w-1/3 data-indeterminate:rounded-full data-indeterminate:transition-none"
      />
    </ProgressPrimitive.Root>
  );
}
