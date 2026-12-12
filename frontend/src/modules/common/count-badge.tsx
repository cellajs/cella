// review status:unreviewed

import { cn } from '~/utils/cn';
import { formatCount } from '~/utils/format-count';

const variantClasses = {
  primary: 'bg-primary text-primary-foreground',
  brand: 'bg-brand text-brand-foreground',
  // For rows the person put out of the way, e.g. hidden or archived
  muted: 'bg-muted text-muted-foreground',
  destructive: 'bg-destructive text-intent-foreground',
};

interface CountBadgeProps {
  count: number;
  variant?: keyof typeof variantClasses;
  className?: string;
}

/** Compact from a thousand up (1.2k); the caller decides when the badge shows. */
export function CountBadge({ count, variant = 'brand', className }: CountBadgeProps) {
  return (
    <span
      className={cn(
        'flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-xs leading-none font-bold',
        variantClasses[variant],
        className,
      )}
    >
      {formatCount(count)}
    </span>
  );
}
