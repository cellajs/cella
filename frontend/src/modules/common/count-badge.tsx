// review:unreviewed

import { cn } from '~/utils/cn';
import { formatCount } from '~/utils/format-count';

const variantClasses = {
  primary: 'bg-primary text-primary-foreground',
  brand: 'bg-brand text-brand-foreground',
  muted: 'bg-muted text-muted-foreground',
  destructive: 'bg-destructive text-intent-foreground',
};

interface CountBadgeProps {
  count: number;
  variant?: keyof typeof variantClasses;
  className?: string;
}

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
